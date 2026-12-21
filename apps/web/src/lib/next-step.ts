// Pure wayfinding decisions: "where am I and what do I do next?". No database, no clock reads:
// callers pass `now` and the evidence, so every branch is unit-testable. Used by the topic page
// panel, the module page's next-step line and the home page rows.
import { formatWait } from "@/server/progress/rules";

/** A 0..1 score as learners read it: "8%". */
const asPercent = (score: number): string => `${Math.round(score * 100)}%`;

export type StepConcept = {
  name: string;
  mastered: boolean;
  score: number | null;
  writtenAttempts: number;
  distinctDays: number;
};

export type StepRules = { scoreThreshold: number; minDays: number; requireWritten: boolean };

export type NextStepInput = {
  moduleHref: string;
  now: Date;
  rules: StepRules;
  concepts: StepConcept[];
  studyGuideReady: boolean;
  /** The module's active assessment, if one is being written or taken. */
  assessment: {
    id: string;
    status: "generating" | "in_progress";
    answered: number;
    total: number;
  } | null;
  /** Present after a Not Yet, until the module is mastered. */
  retake: {
    availableAt: Date;
    allowed: boolean;
    done: number;
    total: number;
    practiceSetId: string | null;
    practiceSetReady: boolean;
  } | null;
  canStartAssessment: boolean;
  /**
   * The module's lessons, or null when they do not apply (a mastered module, or not read yet).
   * `status` says why the gate is closed when there is no lesson to read.
   */
  lessons: LessonsForStep | null;
};

export type LessonsForStep = {
  gateOpen: boolean;
  status: "none" | "generating" | "ready" | "failed";
  /** The first unread lesson. */
  next: { position: number; title: string; minutes: number } | null;
  count: number;
};

export type NextStepKind =
  | "resume-assessment"
  | "wait-assessment"
  | "retake"
  | "prescription"
  | "wait-retake"
  | "assess"
  | "practise"
  | "read"
  | "study";

export type NextStep = {
  kind: NextStepKind;
  /** One line: where the learner stands. */
  status: string;
  /** The Continue button's words. */
  action: string;
  href: string;
  tone: "busy" | "action" | "ready" | "idle";
  /** Set on a `read` step that has a lesson to read. */
  lesson?: { position: number; title: string; count: number; minutes: number };
};

const EPSILON = 1e-9;

/** The single most useful thing to do for the concepts that are not ready yet. */
export function practiceHint(concepts: StepConcept[], rules: StepRules): string | null {
  const open = concepts.filter((c) => !c.mastered);
  if (open.length === 0) return null;

  const unanswered = open.find((c) => c.score === null);
  if (unanswered) return `practise ${unanswered.name}`;

  const low = open
    .filter((c) => (c.score ?? 0) < rules.scoreThreshold - EPSILON)
    .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))[0];
  if (low) {
    return `practise ${low.name} (${asPercent(low.score ?? 0)} of ${asPercent(rules.scoreThreshold)})`;
  }

  if (rules.requireWritten) {
    const unwritten = open.find((c) => c.writtenAttempts === 0);
    if (unwritten) return `write an answer on ${unwritten.name}`;
  }

  if (open.some((c) => c.distinctDays < rules.minDays)) {
    return `answer again on another day (${rules.minDays}-day rule)`;
  }
  return null;
}

export function retakeWait(availableAt: Date, now: Date): string {
  const ms = availableAt.getTime() - now.getTime();
  return ms > 0 ? `retake opens in ${formatWait(ms)}` : "retake open";
}

/** Unread lessons come before any testing: the gate keeps the quiz and assessment closed. */
function readStep(lessons: LessonsForStep, moduleHref: string): NextStep {
  const next = lessons.next;
  if (next) {
    return {
      kind: "read",
      status: `Lesson ${next.position} of ${lessons.count}: ${next.title}`,
      action: "Read lesson",
      href: `${moduleHref}/lessons/${next.position}`,
      tone: "action",
      lesson: {
        position: next.position,
        title: next.title,
        count: lessons.count,
        minutes: next.minutes,
      },
    };
  }
  // No lesson to open: they are not written yet, being written, or could not be written.
  if (lessons.status === "failed") {
    return {
      kind: "read",
      status: "Lessons could not be written",
      action: "Try again",
      href: moduleHref,
      tone: "action",
    };
  }
  return {
    kind: "read",
    status:
      lessons.status === "generating" ? "Lessons are being written" : "Lessons are not written yet",
    action: "Open the lessons",
    href: moduleHref,
    tone: lessons.status === "generating" ? "busy" : "action",
  };
}

/** Order matters: an assessment in flight beats unread lessons, then a retake, readiness, practice. */
export function decideNextStep(i: NextStepInput): NextStep {
  const { moduleHref } = i;

  if (i.assessment?.status === "in_progress") {
    return {
      kind: "resume-assessment",
      status: `Assessment in progress, ${i.assessment.answered} of ${i.assessment.total} saved`,
      action: "Resume the assessment",
      href: `${moduleHref}/assessment/${i.assessment.id}`,
      tone: "busy",
    };
  }
  if (i.assessment?.status === "generating") {
    return {
      kind: "wait-assessment",
      status: "Writing your assessment questions",
      action: "Open the assessment",
      href: `${moduleHref}/assessment/${i.assessment.id}`,
      tone: "busy",
    };
  }

  if (i.lessons && !i.lessons.gateOpen) return readStep(i.lessons, moduleHref);

  if (i.retake) {
    const r = i.retake;
    const status = `Not Yet: ${retakeWait(r.availableAt, i.now)}, ${r.done} of ${r.total} prescription done`;
    if (r.allowed) {
      return {
        kind: "retake",
        status,
        action: "Start the retake",
        href: `${moduleHref}#section-3`,
        tone: "ready",
      };
    }
    if (r.done < r.total && r.practiceSetId && r.practiceSetReady) {
      return {
        kind: "prescription",
        status,
        action: "Continue the prescription",
        href: `${moduleHref}/practice/${r.practiceSetId}`,
        tone: "action",
      };
    }
    return {
      kind: "wait-retake",
      status,
      action: "See what is left",
      href: `${moduleHref}#section-3`,
      tone: "action",
    };
  }

  if (i.canStartAssessment) {
    return {
      kind: "assess",
      status: "Every concept is ready. Assessment ready to start",
      action: "Take the assessment",
      href: `${moduleHref}#section-3`,
      tone: "ready",
    };
  }

  const ready = i.concepts.filter((c) => c.mastered).length;
  const hint = practiceHint(i.concepts, i.rules);
  const status = `${ready} of ${i.concepts.length} concepts ready${hint ? `; next: ${hint}` : ""}`;
  if (!i.studyGuideReady && ready === 0 && i.concepts.every((c) => c.score === null)) {
    return {
      kind: "study",
      status,
      action: "Start with the study guide",
      href: moduleHref,
      tone: "idle",
    };
  }
  return {
    kind: "practise",
    status,
    action: "Continue practising",
    href: `${moduleHref}#section-2`,
    tone: "idle",
  };
}

// ─── Home page rows ──────────────────────────────────────────────────────────

export type TopicProgressInput = {
  generationStatus: "idle" | "mapping" | "pathing" | "ready" | "failed";
  sourceCount: number;
  moduleCount: number;
  masteredCount: number;
  currentPosition: number | null;
  assessment: { status: string; retakeAvailableAt: Date | null } | null;
};

export type TopicProgress = {
  /** "Module 2 of 7 · 1 mastered", or null before a path exists. */
  progress: string | null;
  status: string;
  tone: "busy" | "action" | "ready" | "idle";
};

export function describeTopicProgress(t: TopicProgressInput, now: Date): TopicProgress {
  const generating = t.generationStatus === "mapping" || t.generationStatus === "pathing";
  if (t.moduleCount === 0) {
    if (generating) return { progress: null, status: "Generating", tone: "busy" };
    if (t.sourceCount === 0) return { progress: null, status: "No sources yet", tone: "idle" };
    if (t.generationStatus === "failed")
      return { progress: null, status: "Map not built yet", tone: "action" };
    return { progress: null, status: "Ready to map", tone: "idle" };
  }

  const progress =
    t.masteredCount >= t.moduleCount || t.currentPosition === null
      ? `${t.moduleCount} of ${t.moduleCount} modules mastered`
      : `Module ${t.currentPosition} of ${t.moduleCount} · ${t.masteredCount} mastered`;

  if (generating) return { progress, status: "Generating", tone: "busy" };
  if (t.masteredCount >= t.moduleCount) return { progress, status: "Mastered", tone: "ready" };
  if (t.assessment?.status === "in_progress") {
    return { progress, status: "Assessment in progress", tone: "busy" };
  }
  if (t.assessment?.status === "generating") {
    return { progress, status: "Writing an assessment", tone: "busy" };
  }
  if (t.assessment?.status === "not_yet" && t.assessment.retakeAvailableAt) {
    return {
      progress,
      status: `Not Yet, ${retakeWait(t.assessment.retakeAvailableAt, now)}`,
      tone: "action",
    };
  }
  return { progress, status: "In progress", tone: "idle" };
}

// ─── From the service's module progress ──────────────────────────────────────

/** The parts of ModuleProgress the decision reads (kept structural so tests stay small). */
export type ProgressForStep = {
  module: { id: string; topicId: string };
  concepts: {
    name: string;
    evidence: { score: number | null; writtenAttempts: number; distinctDays: number };
    evaluation: { mastered: boolean };
  }[];
  studyGuide: { status: string } | null;
  practiceSets: { id: string; reason: string; status: string; assessmentId: string | null }[];
  assessments: { id: string; status: string }[];
  activeAssessmentId: string | null;
  retake: {
    assessmentId: string;
    retakeAvailableAt: Date;
    allowed: boolean;
    prescription: { done: boolean }[];
  } | null;
  canStartAssessment: { allowed: boolean };
};

export function toNextStepInput(
  progress: ProgressForStep,
  extra: {
    now: Date;
    rules: StepRules;
    activeCounts: { answered: number; total: number } | null;
    lessons?: LessonsForStep | null;
  },
): NextStepInput {
  const moduleHref = `/topics/${progress.module.topicId}/modules/${progress.module.id}`;
  const active = progress.assessments.find((a) => a.id === progress.activeAssessmentId);
  const retake = progress.retake;
  const prescriptionSet = retake
    ? progress.practiceSets.find(
        (s) => s.reason === "prescription" && s.assessmentId === retake.assessmentId,
      )
    : undefined;

  return {
    moduleHref,
    now: extra.now,
    rules: extra.rules,
    concepts: progress.concepts.map((c) => ({
      name: c.name,
      mastered: c.evaluation.mastered,
      score: c.evidence.score,
      writtenAttempts: c.evidence.writtenAttempts,
      distinctDays: c.evidence.distinctDays,
    })),
    studyGuideReady: progress.studyGuide?.status === "ready",
    assessment:
      active && (active.status === "generating" || active.status === "in_progress")
        ? {
            id: active.id,
            status: active.status,
            answered: extra.activeCounts?.answered ?? 0,
            total: extra.activeCounts?.total ?? 0,
          }
        : null,
    retake: retake
      ? {
          availableAt: new Date(retake.retakeAvailableAt),
          allowed: retake.allowed,
          done: retake.prescription.filter((p) => p.done).length,
          total: retake.prescription.length,
          practiceSetId: prescriptionSet?.id ?? null,
          practiceSetReady: prescriptionSet?.status === "ready",
        }
      : null,
    canStartAssessment: progress.canStartAssessment.allowed,
    lessons: extra.lessons ?? null,
  };
}
