// Service layer: module progress, assessments and practice-set requests.
//
// An assessment is the gate: fresh questions, graded server-side, Pass or Not Yet. Nothing about
// scores or answers is revealed to the client until the assessment is submitted. All time goes
// through the injected clock so cooldowns and the days rule are testable without waiting.
import type { QuizItem } from "contracts";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getConfig } from "@/config";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  concepts,
  conceptSources,
  learningPaths,
  moduleConcepts,
  pathModules,
  practiceSets,
  type PracticeSetReason,
  sourceChunks,
  studyGuides,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { getLlmClient } from "@/server/llm/client";
import type { LlmClient } from "@/server/llm/types";
import {
  countWrittenAttemptsSince,
  getModuleConceptEvidence,
  type ModuleConceptEvidence,
} from "@/server/progress/evidence";
import {
  decideAssessmentOutcome,
  decideReadiness,
  decideRetake,
  evaluateConcept,
  type AssessmentOutcome,
  type ConceptEvaluation,
  type ConceptEvidence,
  type ModuleState,
  type ReadinessDecision,
} from "@/server/progress/rules";
import { enqueueGenerationJob, type JobEnqueuer } from "./assessment-jobs";
import { applyAttemptToMastery } from "./mastery";
import { syncCourseCompletion } from "./programs";
import { enrollPassedModule } from "./review-enroll";
import {
  gradeAndStoreAttempt,
  toAttemptResult,
  type AttemptDeps,
  type AttemptResult,
  type Reread,
} from "./attempts";
import { requireLessonsRead } from "./lessons";
import { getModuleStateFor, lockedMessage } from "./module-progress";
import { toLearnerView, type LearnerItemView } from "./quizzes";

export { getModuleStateFor } from "./module-progress";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type AssessmentRow = typeof assessments.$inferSelect;
type ArtifactStatus = (typeof practiceSets.$inferSelect)["status"];

const ACTIVE_STATUSES = ["generating", "in_progress"] as const;
const REREAD_LIMIT = 3;
const PRACTICE_PASS_SCORE = 0.7; // the app-wide "re-read below this" line

// ─── Deps ────────────────────────────────────────────────────────────────────

export type AssessmentDeps = {
  db: Db;
  clock: () => Date;
  enqueue: JobEnqueuer;
  /** Grading client and model, used by answerAssessmentItem only. */
  client?: LlmClient;
  model?: string;
  /** Code challenge grading hooks (tests inject fakes). */
  runCode?: AttemptDeps["runCode"];
  gradeExplanation?: AttemptDeps["gradeExplanation"];
};

const defaultDeps = (): AssessmentDeps => ({
  db: defaultDb,
  clock: () => new Date(),
  enqueue: enqueueGenerationJob,
});

const uuid = z.uuid();
function requireUuid(id: string, what: string): void {
  if (!uuid.safeParse(id).success) {
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

export type ConceptProgress = {
  conceptId: string;
  slug: string;
  name: string;
  evidence: ConceptEvidence;
  evaluation: ConceptEvaluation;
};

export type PrescriptionWeakConcept = {
  conceptId: string;
  slug: string;
  name: string;
  mean: number;
  reread: { sourceId: string; position: number; label: string }[];
  explainPrompt: string;
};

/** What is stored in `assessments.prescription`. */
export type StoredPrescription = {
  weakConcepts: PrescriptionWeakConcept[];
  practiceSetId: string;
  completedWhen: string;
};

export type PrescriptionProgress = {
  conceptId: string;
  name: string;
  newWrittenAttempts: number;
  done: boolean;
};

export type RetakeStatus = {
  /** The Not Yet this retake follows. */
  assessmentId: string;
  retakeAvailableAt: Date;
  prescription: PrescriptionProgress[];
  allowed: boolean;
  reasons: string[];
};

export type ModuleProgress = {
  module: { id: string; topicId: string; position: number; title: string; goal: string };
  state: ModuleState;
  reasons: string[];
  masteredAt: Date | null;
  concepts: ConceptProgress[];
  readiness: ReadinessDecision;
  studyGuide: { status: ArtifactStatus; error: string | null } | null;
  practiceSets: {
    id: string;
    reason: PracticeSetReason;
    status: ArtifactStatus;
    error: string | null;
    conceptIds: string[];
    assessmentId: string | null;
    itemCount: number;
    createdAt: Date;
  }[];
  assessments: {
    id: string;
    attemptNumber: number;
    status: AssessmentRow["status"];
    error: string | null;
    startedAt: Date | null;
    submittedAt: Date | null;
    retakeAvailableAt: Date | null;
    outcome: AssessmentOutcome["outcome"] | null;
    overall: number | null;
  }[];
  /** The generating or in-progress assessment, if any. */
  activeAssessmentId: string | null;
  /** Set after a Not Yet while the module is not mastered. */
  retake: RetakeStatus | null;
  canStartAssessment: { allowed: boolean; reasons: string[] };
};

export type AssessmentItemView = LearnerItemView & {
  activityId: string;
  position: number;
  conceptNames: { slug: string; name: string }[];
  answered: boolean;
  /** Graded result with the revealed answer. Present only after submission. */
  result?: AttemptResult;
};

export type AssessmentView = {
  id: string;
  moduleId: string;
  topicId: string;
  attemptNumber: number;
  status: AssessmentRow["status"];
  error: string | null;
  startedAt: Date | null;
  submittedAt: Date | null;
  retakeAvailableAt: Date | null;
  total: number;
  answered: number;
  items: AssessmentItemView[];
  /** Present only after submission (passed or not_yet). */
  outcome?: {
    outcome: "passed" | "not_yet";
    overall: number;
    perConcept: { slug: string; name: string; mean: number; items: number }[];
    weakConcepts: string[];
    prescription: {
      weakConcepts: (PrescriptionWeakConcept & { newWrittenAttempts: number; done: boolean })[];
      practiceSet: { id: string; status: ArtifactStatus; error: string | null } | null;
      completedWhen: string;
      complete: boolean;
    } | null;
    retake: { allowed: boolean; reasons: string[]; availableAt: Date | null } | null;
  };
};

// ─── Shared loading ──────────────────────────────────────────────────────────

async function loadModule(db: Db | Tx, moduleId: string) {
  requireUuid(moduleId, "module");
  const [row] = await db
    .select({
      id: pathModules.id,
      position: pathModules.position,
      title: pathModules.title,
      goal: pathModules.goal,
      masteredAt: pathModules.masteredAt,
      topicId: learningPaths.topicId,
    })
    .from(pathModules)
    .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
    .where(eq(pathModules.id, moduleId));
  if (!row) throw new ServiceError("That module does not exist.", "not_found");
  return row;
}

async function loadAssessment(db: Db | Tx, assessmentId: string): Promise<AssessmentRow> {
  requireUuid(assessmentId, "assessment");
  const [row] = await db.select().from(assessments).where(eq(assessments.id, assessmentId));
  if (!row) throw new ServiceError("That assessment does not exist.", "not_found");
  return row;
}

function evaluateModule(evidence: ModuleConceptEvidence[]) {
  const { mastery } = getConfig();
  const evaluated: ConceptProgress[] = evidence.map((c) => ({
    ...c,
    evaluation: evaluateConcept(c.evidence, mastery),
  }));
  const readiness = decideReadiness(
    evaluated.map((c) => ({ name: c.name, evaluation: c.evaluation })),
  );
  return { evaluated, readiness };
}

const describeMissing = (readiness: ReadinessDecision): string[] =>
  readiness.missing.map((m) => `"${m.name}" is not mastered yet (${m.reasons.join("; ")})`);

async function prescriptionProgress(
  db: Db | Tx,
  assessment: AssessmentRow,
): Promise<PrescriptionProgress[]> {
  const stored = assessment.prescription as StoredPrescription | null;
  const weak = stored?.weakConcepts ?? [];
  if (weak.length === 0 || !assessment.submittedAt) return [];
  const counts = await countWrittenAttemptsSince(
    db,
    weak.map((w) => w.conceptId),
    assessment.submittedAt,
    { practiceOnly: true },
  );
  return weak.map((w) => {
    const n = counts.get(w.conceptId) ?? 0;
    return { conceptId: w.conceptId, name: w.name, newWrittenAttempts: n, done: n >= 1 };
  });
}

async function computeRetake(
  db: Db | Tx,
  notYet: AssessmentRow,
  readiness: ReadinessDecision,
  now: Date,
): Promise<RetakeStatus> {
  const prescription = await prescriptionProgress(db, notYet);
  const retakeAvailableAt = notYet.retakeAvailableAt ?? notYet.submittedAt ?? now;
  const decision = decideRetake({
    now,
    retakeAvailableAt,
    prescription: prescription.map((p) => ({
      conceptId: p.conceptId,
      name: p.name,
      newWrittenAttempts: p.newWrittenAttempts,
    })),
    readiness,
  });
  return { assessmentId: notYet.id, retakeAvailableAt, prescription, ...decision };
}

/** The most recent Not Yet for a module, if any. */
function latestNotYet(history: AssessmentRow[]): AssessmentRow | undefined {
  return history.filter((a) => a.status === "not_yet").at(-1);
}

// ─── getModuleProgress ───────────────────────────────────────────────────────

/** Everything the module page needs: gate state, readiness, artifacts, history and retake. */
export async function getModuleProgress(
  moduleId: string,
  deps: Pick<AssessmentDeps, "db" | "clock"> = defaultDeps(),
): Promise<ModuleProgress> {
  const { db } = deps;
  const mod = await loadModule(db, moduleId);
  const { state, reasons } = await getModuleStateFor(moduleId, db);
  const evidence = await getModuleConceptEvidence(db, moduleId, getConfig().timezone);
  const { evaluated, readiness } = evaluateModule(evidence);

  const [guide] = await db.select().from(studyGuides).where(eq(studyGuides.moduleId, moduleId));
  const sets = await db
    .select()
    .from(practiceSets)
    .where(eq(practiceSets.moduleId, moduleId))
    .orderBy(asc(practiceSets.createdAt));
  const setCounts = sets.length
    ? await db
        .select({ id: activities.practiceSetId, total: sql<number>`count(*)::int` })
        .from(activities)
        .where(
          inArray(
            activities.practiceSetId,
            sets.map((s) => s.id),
          ),
        )
        .groupBy(activities.practiceSetId)
    : [];
  const history = await db
    .select()
    .from(assessments)
    .where(eq(assessments.moduleId, moduleId))
    .orderBy(asc(assessments.attemptNumber));

  const active = history.find((a) => (ACTIVE_STATUSES as readonly string[]).includes(a.status));
  const notYet = state === "mastered" ? undefined : latestNotYet(history);
  const retake = notYet ? await computeRetake(db, notYet, readiness, deps.clock()) : null;

  let gate: { allowed: boolean; reasons: string[] };
  if (state === "locked") gate = { allowed: false, reasons };
  else if (state === "mastered") {
    gate = { allowed: false, reasons: ["This module is already mastered."] };
  } else if (active) {
    gate = { allowed: false, reasons: ["An assessment is already in progress."] };
  } else if (retake) {
    // decideRetake already folds readiness in.
    gate = { allowed: retake.allowed, reasons: retake.reasons };
  } else {
    gate = { allowed: readiness.ready, reasons: describeMissing(readiness) };
  }

  const countBySet = new Map(setCounts.map((c) => [c.id, c.total]));
  return {
    module: {
      id: mod.id,
      topicId: mod.topicId,
      position: mod.position,
      title: mod.title,
      goal: mod.goal,
    },
    state,
    reasons,
    masteredAt: mod.masteredAt,
    concepts: evaluated,
    readiness,
    studyGuide: guide ? { status: guide.status, error: guide.error } : null,
    practiceSets: sets.map((s) => ({
      id: s.id,
      reason: s.reason,
      status: s.status,
      error: s.error,
      conceptIds: s.conceptIds,
      assessmentId: s.assessmentId,
      itemCount: countBySet.get(s.id) ?? 0,
      createdAt: s.createdAt,
    })),
    assessments: history.map((a) => {
      const summary = a.summary as AssessmentOutcome | null;
      return {
        id: a.id,
        attemptNumber: a.attemptNumber,
        status: a.status,
        error: a.error,
        startedAt: a.startedAt,
        submittedAt: a.submittedAt,
        retakeAvailableAt: a.retakeAvailableAt,
        outcome: summary?.outcome ?? null,
        overall: summary?.overall ?? null,
      };
    }),
    activeAssessmentId: active?.id ?? null,
    retake,
    canStartAssessment: gate,
  };
}

// ─── startAssessment ─────────────────────────────────────────────────────────

const isUniqueViolation = (error: unknown): boolean => {
  const code = (error as { code?: string; cause?: { code?: string } } | null) ?? {};
  return code.code === "23505" || code.cause?.code === "23505";
};

/**
 * Creates the assessment row (status generating) and queues its generation. The job handler
 * moves it to in_progress (and sets started_at) or failed.
 */
export async function startAssessment(
  moduleId: string,
  deps: AssessmentDeps = defaultDeps(),
): Promise<{ assessmentId: string }> {
  const { db } = deps;
  const progress = await getModuleProgress(moduleId, deps);

  if (progress.state === "locked")
    throw new ServiceError(lockedMessage(progress.reasons), "conflict");
  if (progress.state === "mastered") {
    throw new ServiceError("This module is already mastered.", "conflict");
  }
  await requireLessonsRead(moduleId, db);
  if (progress.activeAssessmentId) {
    throw new ServiceError("An assessment is already in progress for this module.", "conflict");
  }
  if (!progress.canStartAssessment.allowed) {
    throw new ServiceError(
      `You cannot start the assessment yet. ${progress.canStartAssessment.reasons.join(". ")}.`,
      "conflict",
    );
  }

  let created: { id: string };
  try {
    created = await db.transaction(async (tx) => {
      const [last] = await tx
        .select({ n: assessments.attemptNumber })
        .from(assessments)
        .where(eq(assessments.moduleId, moduleId))
        .orderBy(desc(assessments.attemptNumber))
        .limit(1);
      const [row] = await tx
        .insert(assessments)
        .values({ moduleId, attemptNumber: (last?.n ?? 0) + 1, status: "generating" })
        .returning({ id: assessments.id });
      return row!;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError("An assessment is already in progress for this module.", "conflict");
    }
    throw error;
  }

  try {
    await deps.enqueue("generate-assessment", { assessmentId: created.id });
  } catch (error) {
    console.error("[assessments] could not enqueue generate-assessment:", error);
    await db
      .update(assessments)
      .set({ status: "failed", error: "The background worker is not reachable." })
      .where(eq(assessments.id, created.id));
    throw new ServiceError(
      "The background worker is not reachable, so the assessment could not be queued. Check that the app is running with pnpm dev.",
      "unavailable",
    );
  }
  return { assessmentId: created.id };
}

// ─── getAssessment ───────────────────────────────────────────────────────────

/**
 * In progress: learner views and answered flags only (no scores, feedback, answers or rubrics).
 * Submitted: per-item results with the reveal, the summary and the prescription.
 */
export async function getAssessment(
  assessmentId: string,
  deps: Pick<AssessmentDeps, "db" | "clock"> = defaultDeps(),
): Promise<AssessmentView> {
  const { db } = deps;
  const row = await loadAssessment(db, assessmentId);
  const mod = await loadModule(db, row.moduleId);
  const submitted = row.status === "passed" || row.status === "not_yet";

  const activityRows = await db
    .select()
    .from(activities)
    .where(eq(activities.assessmentId, assessmentId))
    .orderBy(asc(activities.position));
  const attemptRows = activityRows.length
    ? await db
        .select()
        .from(attempts)
        .where(
          inArray(
            attempts.activityId,
            activityRows.map((a) => a.id),
          ),
        )
        .orderBy(asc(attempts.createdAt))
    : [];
  const nameRows = await db
    .select({ slug: concepts.slug, name: concepts.name })
    .from(moduleConcepts)
    .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
    .where(eq(moduleConcepts.moduleId, row.moduleId));
  const nameBySlug = new Map(nameRows.map((c) => [c.slug, c.name]));
  const attemptByActivity = new Map(attemptRows.map((a) => [a.activityId, a]));

  const items: AssessmentItemView[] = activityRows.map((a) => {
    const item = a.payload as unknown as QuizItem;
    const view = toLearnerView(item);
    const attempt = attemptByActivity.get(a.id);
    return {
      ...view,
      activityId: a.id,
      position: a.position,
      conceptNames: view.concepts.map((slug) => ({ slug, name: nameBySlug.get(slug) ?? slug })),
      answered: attempt !== undefined,
      ...(submitted && attempt ? { result: toAttemptResult(attempt, item) } : {}),
    };
  });

  const view: AssessmentView = {
    id: row.id,
    moduleId: row.moduleId,
    topicId: mod.topicId,
    attemptNumber: row.attemptNumber,
    status: row.status,
    error: row.error,
    startedAt: row.startedAt,
    submittedAt: row.submittedAt,
    retakeAvailableAt: row.retakeAvailableAt,
    total: items.length,
    answered: items.filter((i) => i.answered).length,
    items,
  };
  if (!submitted) return view;

  const summary = row.summary as AssessmentOutcome;
  const stored = row.prescription as StoredPrescription | null;
  let prescription: NonNullable<AssessmentView["outcome"]>["prescription"] = null;
  let retake: NonNullable<AssessmentView["outcome"]>["retake"] = null;

  if (row.status === "not_yet" && stored) {
    const progress = await prescriptionProgress(db, row);
    const byConcept = new Map(progress.map((p) => [p.conceptId, p]));
    const [set] = await db
      .select({
        id: practiceSets.id,
        status: practiceSets.status,
        error: practiceSets.error,
      })
      .from(practiceSets)
      .where(eq(practiceSets.id, stored.practiceSetId));
    prescription = {
      weakConcepts: stored.weakConcepts.map((w) => ({
        ...w,
        newWrittenAttempts: byConcept.get(w.conceptId)?.newWrittenAttempts ?? 0,
        done: byConcept.get(w.conceptId)?.done ?? false,
      })),
      practiceSet: set ?? null,
      completedWhen: stored.completedWhen,
      complete: progress.every((p) => p.done),
    };
    const evidence = await getModuleConceptEvidence(db, row.moduleId, getConfig().timezone);
    const decision = await computeRetake(db, row, evaluateModule(evidence).readiness, deps.clock());
    retake = {
      allowed: decision.allowed,
      reasons: decision.reasons,
      availableAt: row.retakeAvailableAt,
    };
  }

  view.outcome = {
    outcome: summary.outcome as "passed" | "not_yet",
    overall: summary.overall,
    perConcept: summary.perConcept.map((c) => ({ ...c, name: nameBySlug.get(c.slug) ?? c.slug })),
    weakConcepts: summary.weakConcepts,
    prescription,
    retake,
  };
  return view;
}

// ─── answerAssessmentItem ────────────────────────────────────────────────────

/** Items being graded right now in this process, so a double click cannot grade one twice. */
const gradingInFlight = new Set<string>();

/**
 * Grades and stores one assessment answer and returns NO grade. Concept mastery is not touched
 * until submitAssessment.
 * One answer per item; only while the assessment is in progress.
 */
export async function answerAssessmentItem(
  assessmentId: string,
  activityId: string,
  response: unknown,
  deps: AssessmentDeps = defaultDeps(),
): Promise<{ saved: true; answered: number; total: number }> {
  const { db } = deps;
  requireUuid(activityId, "question");
  const row = await loadAssessment(db, assessmentId);
  if (row.status !== "in_progress") {
    throw new ServiceError(
      row.status === "generating"
        ? "The assessment is still being written. Try again in a moment."
        : "This assessment is no longer accepting answers.",
      "conflict",
    );
  }

  const [activity] = await db
    .select({ id: activities.id, assessmentId: activities.assessmentId })
    .from(activities)
    .where(eq(activities.id, activityId));
  if (!activity || activity.assessmentId !== assessmentId) {
    throw new ServiceError("That question is not part of this assessment.", "not_found");
  }

  const [existing] = await db
    .select({ id: attempts.id })
    .from(attempts)
    .where(eq(attempts.activityId, activityId))
    .limit(1);
  if (existing || gradingInFlight.has(activityId)) {
    throw new ServiceError("You have already answered this question.", "conflict");
  }

  gradingInFlight.add(activityId);
  try {
    // Mastery is deferred to submitAssessment, so no score is readable before hand-in.
    await gradeAndStoreAttempt(
      activityId,
      response,
      {
        db,
        client: deps.client ?? getLlmClient(),
        model: deps.model ?? getConfig().models.grading,
        clock: deps.clock,
        runCode: deps.runCode,
        gradeExplanation: deps.gradeExplanation,
      },
      { applyMastery: false, guard: answerGuard(assessmentId, activityId) },
    );
  } finally {
    gradingInFlight.delete(activityId);
  }

  const progress = await answeredCount(db, assessmentId);
  return { saved: true, ...progress };
}

/**
 * Database-level guard for one assessment answer, run inside the attempt's insert transaction.
 * Locks the assessment row (the same lock submitAssessment takes), then rechecks that it is still
 * in progress and that the item has no attempt. Two parallel answers (two tabs, two processes)
 * therefore save exactly one; the loser gets "already answered".
 */
export function answerGuard(assessmentId: string, activityId: string) {
  return async (tx: Tx): Promise<void> => {
    const [row] = await tx
      .select({ status: assessments.status })
      .from(assessments)
      .where(eq(assessments.id, assessmentId))
      .for("update");
    if (row?.status !== "in_progress") {
      throw new ServiceError("This assessment is no longer accepting answers.", "conflict");
    }
    const [existing] = await tx
      .select({ id: attempts.id })
      .from(attempts)
      .where(eq(attempts.activityId, activityId))
      .limit(1);
    if (existing) throw new ServiceError("You have already answered this question.", "conflict");
  };
}

async function answeredCount(
  db: Db | Tx,
  assessmentId: string,
): Promise<{ answered: number; total: number }> {
  const rows = await db
    .select({ id: activities.id, attemptId: attempts.id })
    .from(activities)
    .leftJoin(attempts, eq(attempts.activityId, activities.id))
    .where(eq(activities.assessmentId, assessmentId));
  return {
    total: new Set(rows.map((r) => r.id)).size,
    answered: new Set(rows.filter((r) => r.attemptId).map((r) => r.id)).size,
  };
}

// ─── submitAssessment ────────────────────────────────────────────────────────

const COMPLETED_WHEN = "each weak concept has a new graded written answer after the Not Yet";

const explainPromptFor = (name: string): string =>
  `In your own words, explain ${name}. Say what it is, why it works that way, and give a small example.`;

/** Weak concepts to prescribe for. If the overall mean failed while every concept cleared the bar, target the lowest. */
function prescriptionTargetSlugs(outcome: AssessmentOutcome): string[] {
  if (outcome.weakConcepts.length > 0) return outcome.weakConcepts;
  const lowest = outcome.perConcept.toSorted((a, b) => a.mean - b.mean)[0];
  return lowest ? [lowest.slug] : [];
}

/**
 * Deterministic prescription (no model call): weak concepts, the passages to re-read (from the
 * graded items first, then the concept's own citations), and an explain-it prompt for each.
 */
async function buildPrescription(
  tx: Tx,
  assessmentId: string,
  outcome: AssessmentOutcome,
  gradedItems: { slug: string[]; score: number; reread: Reread | null }[],
  practiceSetId: string,
): Promise<StoredPrescription> {
  const weakSlugs = prescriptionTargetSlugs(outcome);
  const [mod] = await tx
    .select({ moduleId: assessments.moduleId })
    .from(assessments)
    .where(eq(assessments.id, assessmentId));
  const conceptRows = weakSlugs.length
    ? await tx
        .select({ id: concepts.id, slug: concepts.slug, name: concepts.name })
        .from(moduleConcepts)
        .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
        .where(and(eq(moduleConcepts.moduleId, mod!.moduleId), inArray(concepts.slug, weakSlugs)))
    : [];
  const citationRows = conceptRows.length
    ? await tx
        .select({
          conceptId: conceptSources.conceptId,
          sourceId: sourceChunks.sourceId,
          position: sourceChunks.position,
          label: sourceChunks.anchorLabel,
        })
        .from(conceptSources)
        .innerJoin(sourceChunks, eq(sourceChunks.id, conceptSources.chunkId))
        .where(
          inArray(
            conceptSources.conceptId,
            conceptRows.map((c) => c.id),
          ),
        )
        .orderBy(asc(sourceChunks.position))
    : [];

  const weakConcepts: PrescriptionWeakConcept[] = conceptRows.map((c) => {
    const fromItems = gradedItems
      .filter((i) => i.slug.includes(c.slug) && i.score < PRACTICE_PASS_SCORE && i.reread)
      .map((i) => ({
        sourceId: i.reread!.sourceId,
        position: i.reread!.position,
        label: i.reread!.label,
      }));
    const fromConcept = citationRows
      .filter((r) => r.conceptId === c.id)
      .map(({ sourceId, position, label }) => ({ sourceId, position, label }));
    const seen = new Set<string>();
    const reread = [...fromItems, ...fromConcept]
      .filter((r) => {
        const key = `${r.sourceId}:${r.position}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, REREAD_LIMIT);
    return {
      conceptId: c.id,
      slug: c.slug,
      name: c.name,
      mean: outcome.perConcept.find((p) => p.slug === c.slug)?.mean ?? 0,
      reread,
      explainPrompt: explainPromptFor(c.name),
    };
  });
  return { weakConcepts, practiceSetId, completedWhen: COMPLETED_WHEN };
}

/**
 * Scores the assessment. Passed: module mastered, next module opens. Not Yet: retake cooldown,
 * a deterministic prescription, and a prescription practice set queued for generation.
 * Idempotent: submitting an already submitted assessment returns its view.
 */
export async function submitAssessment(
  assessmentId: string,
  deps: AssessmentDeps = defaultDeps(),
): Promise<AssessmentView> {
  const { db } = deps;
  const now = deps.clock();
  const config = getConfig();
  let queuedSet: string | null = null;

  await db.transaction(async (tx) => {
    // Lock the row so two submits cannot both transition it.
    const [row] = await tx
      .select()
      .from(assessments)
      .where(eq(assessments.id, assessmentId))
      .for("update");
    if (!row) throw new ServiceError("That assessment does not exist.", "not_found");
    if (row.status === "passed" || row.status === "not_yet") return;
    if (row.status !== "in_progress") {
      throw new ServiceError("This assessment cannot be submitted right now.", "conflict");
    }

    const itemRows = await tx
      .select({
        id: activities.id,
        payload: activities.payload,
        score: attempts.score,
        feedback: attempts.feedback,
        answeredAt: attempts.createdAt,
      })
      .from(activities)
      .leftJoin(attempts, eq(attempts.activityId, activities.id))
      .where(eq(activities.assessmentId, assessmentId))
      .orderBy(asc(activities.position));
    const graded = itemRows.map((r) => ({
      conceptSlugs: (r.payload as unknown as QuizItem).concepts,
      score: r.score,
    }));
    const outcome = decideAssessmentOutcome(graded, config.assessment);
    if (outcome.outcome === "incomplete") {
      const missing = graded.filter((g) => g.score === null).length;
      throw new ServiceError(
        `Answer every question before submitting. ${missing} ${missing === 1 ? "question is" : "questions are"} still unanswered.`,
        "invalid",
      );
    }

    // Hand-in: only now do the answers count toward concept mastery. This runs once, because a
    // submitted assessment returns early above (status check under the row lock).
    for (const r of itemRows) {
      if (r.score === null || !r.answeredAt) continue;
      const conceptIds = (
        await tx
          .select({ id: activityConcepts.conceptId })
          .from(activityConcepts)
          .where(eq(activityConcepts.activityId, r.id))
      ).map((c) => c.id);
      await applyAttemptToMastery(tx, conceptIds, r.score, r.answeredAt);
    }

    if (outcome.outcome === "passed") {
      await tx
        .update(assessments)
        .set({
          status: "passed",
          submittedAt: now,
          summary: outcome as unknown as Record<string, unknown>,
        })
        .where(eq(assessments.id, assessmentId));
      await tx.update(pathModules).set({ masteredAt: now }).where(eq(pathModules.id, row.moduleId));
      // The last module of a course topic completes the course (and so opens the next one) in
      // the same transaction as the Pass.
      const [owner] = await tx
        .select({ topicId: learningPaths.topicId })
        .from(pathModules)
        .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
        .where(eq(pathModules.id, row.moduleId));
      if (owner) await syncCourseCompletion(tx, owner.topicId, now);
      // The module's concepts join spaced review in the same transaction as the Pass, so a
      // mastered module is never left without a schedule.
      await enrollPassedModule(
        tx,
        row.moduleId,
        new Map(outcome.perConcept.map((p) => [p.slug, p.mean])),
        now,
      );
      return;
    }

    // Not Yet.
    const retakeAvailableAt = new Date(
      now.getTime() + config.assessment.retakeCooldownHours * 3_600_000,
    );
    const targetSlugs = prescriptionTargetSlugs(outcome);
    const targetIds = targetSlugs.length
      ? (
          await tx
            .select({ id: concepts.id })
            .from(moduleConcepts)
            .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
            .where(
              and(eq(moduleConcepts.moduleId, row.moduleId), inArray(concepts.slug, targetSlugs)),
            )
        ).map((c) => c.id)
      : [];

    const [set] = await tx
      .insert(practiceSets)
      .values({
        moduleId: row.moduleId,
        reason: "prescription",
        conceptIds: targetIds,
        assessmentId,
        status: "generating",
      })
      .returning({ id: practiceSets.id });

    const rereadByActivity = new Map(
      itemRows.map((r) => [
        r.id,
        (r.feedback as { reread?: Reread | null } | null)?.reread ?? null,
      ]),
    );
    const prescription = await buildPrescription(
      tx,
      assessmentId,
      outcome,
      itemRows.map((r) => ({
        slug: (r.payload as unknown as QuizItem).concepts,
        score: r.score ?? 0,
        reread: rereadByActivity.get(r.id) ?? null,
      })),
      set!.id,
    );
    await tx
      .update(assessments)
      .set({
        status: "not_yet",
        submittedAt: now,
        retakeAvailableAt,
        summary: outcome as unknown as Record<string, unknown>,
        prescription: prescription as unknown as Record<string, unknown>,
      })
      .where(eq(assessments.id, assessmentId));
    queuedSet = set!.id;
  });

  if (queuedSet) await enqueuePracticeSet(deps, queuedSet);
  return getAssessment(assessmentId, deps);
}

/** Queues a practice set job; on failure marks the set failed (the learner can ask for more). */
export async function enqueuePracticeSet(
  deps: AssessmentDeps,
  practiceSetId: string,
): Promise<void> {
  try {
    await deps.enqueue("generate-practice-set", { practiceSetId });
  } catch (error) {
    console.error("[assessments] could not enqueue generate-practice-set:", error);
    await deps.db
      .update(practiceSets)
      .set({ status: "failed", error: "The background worker is not reachable." })
      .where(eq(practiceSets.id, practiceSetId));
  }
}

// ─── requestPracticeSet ──────────────────────────────────────────────────────

/** Queues a targeted practice set. Defaults to the module's concepts that are not mastered yet. */
export async function requestPracticeSet(
  moduleId: string,
  conceptIds?: string[],
  deps: AssessmentDeps = defaultDeps(),
): Promise<{ practiceSetId: string }> {
  const { db } = deps;
  const mod = await loadModule(db, moduleId);
  const { state, reasons } = await getModuleStateFor(moduleId, db);
  if (state === "locked") throw new ServiceError(lockedMessage(reasons), "conflict");
  await requireLessonsRead(moduleId, db);

  const evidence = await getModuleConceptEvidence(db, moduleId, getConfig().timezone);
  const { evaluated } = evaluateModule(evidence);

  let targets: string[];
  if (conceptIds && conceptIds.length > 0) {
    const inModule = new Set(evaluated.map((c) => c.conceptId));
    const unknown = conceptIds.filter((id) => !inModule.has(id));
    if (unknown.length > 0) {
      throw new ServiceError("Those concepts are not part of this module.", "invalid");
    }
    targets = [...new Set(conceptIds)];
  } else {
    targets = evaluated.filter((c) => !c.evaluation.mastered).map((c) => c.conceptId);
    if (targets.length === 0) {
      throw new ServiceError(
        "Every concept in this module already meets the mastery rule, so there is nothing to catch up on.",
        "conflict",
      );
    }
  }

  const [inFlight] = await db
    .select({ id: practiceSets.id })
    .from(practiceSets)
    .where(and(eq(practiceSets.moduleId, mod.id), eq(practiceSets.status, "generating")))
    .limit(1);
  if (inFlight) {
    throw new ServiceError("A practice set is already being written for this module.", "conflict");
  }

  const [set] = await db
    .insert(practiceSets)
    .values({ moduleId, reason: "targeted", conceptIds: targets, status: "generating" })
    .returning({ id: practiceSets.id });
  await enqueuePracticeSet(deps, set!.id);

  const [after] = await db
    .select({ status: practiceSets.status, error: practiceSets.error })
    .from(practiceSets)
    .where(eq(practiceSets.id, set!.id));
  if (after?.status === "failed") {
    throw new ServiceError(
      "The background worker is not reachable, so the practice set could not be queued. Check that the app is running with pnpm dev.",
      "unavailable",
    );
  }
  return { practiceSetId: set!.id };
}
