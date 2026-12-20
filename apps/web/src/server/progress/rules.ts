// Pure mastery-gate rules. No database, no clock, no config reads: callers gather evidence and
// pass rules in, so every boundary is unit-testable. See docs/DECISIONS.md (mastery gates).
import type { MasteryRules, PassRules } from "@/config";

export type { MasteryRules, PassRules };

/**
 * Scores come from float arithmetic and float4 (`real`) storage: a stored 0.7 is 0.699999988 when
 * a query casts it, and weighted means are rarely exact. 1e-6 is far below any meaningful score
 * step and far above float32 error (about 6e-8).
 */
export const SCORE_EPSILON = 1e-6;
const EPSILON = SCORE_EPSILON;
export const atLeast = (value: number, bound: number): boolean => value >= bound - EPSILON;
const fmt = (n: number): string => n.toFixed(2);
const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

// ─── Concept ──────────────────────────────────────────────────────────────────

export type ConceptEvidence = {
  /** concept_mastery.score, null if never attempted. */
  score: number | null;
  /** Graded non-multiple-choice attempts on this concept. */
  writtenAttempts: number;
  /** Distinct local calendar days with a graded attempt. */
  distinctDays: number;
};

export type ConceptEvaluation = { mastered: boolean; reasons: string[] };

/** A concept is mastered when score, written-answer and distinct-days requirements all hold. */
export function evaluateConcept(e: ConceptEvidence, r: MasteryRules): ConceptEvaluation {
  const reasons: string[] = [];

  if (e.score === null) {
    reasons.push(`no graded answers yet, needs score ${fmt(r.scoreThreshold)}`);
  } else if (!atLeast(e.score, r.scoreThreshold)) {
    reasons.push(`score ${fmt(e.score)}, needs ${fmt(r.scoreThreshold)}`);
  }

  if (r.requireWritten && e.writtenAttempts < 1) {
    reasons.push("needs at least one written answer");
  }

  if (e.distinctDays < r.minDays) {
    reasons.push(
      `answered on ${e.distinctDays} of ${r.minDays} ${plural(r.minDays, "day", "days")}`,
    );
  }

  return { mastered: reasons.length === 0, reasons };
}

// ─── Module state ─────────────────────────────────────────────────────────────

export type ModuleGateInput = {
  position: number;
  /** Set when an assessment was passed. */
  masteredAt: Date | null;
  previousModule: { title: string; masteredAt: Date | null } | null;
  /**
   * Prerequisite concepts that live in other modules. satisfied = that module is mastered OR the
   * concept itself meets evaluateConcept.
   */
  crossModulePrereqs: { conceptName: string; satisfied: boolean }[];
  /**
   * Set when the module's course is locked by an earlier course of its program. It locks every
   * unmastered module of the course with this reason alone.
   */
  courseLockReason?: string | null;
};

export type ModuleState = "locked" | "open" | "mastered";

export function decideModuleState(i: ModuleGateInput): { state: ModuleState; reasons: string[] } {
  // Sticky: a recorded pass is never undone by later score drift or changed prerequisites.
  if (i.masteredAt !== null) return { state: "mastered", reasons: [] };

  if (i.courseLockReason) return { state: "locked", reasons: [i.courseLockReason] };

  const reasons: string[] = [];
  if (i.previousModule !== null && i.previousModule.masteredAt === null) {
    reasons.push(`Pass the "${i.previousModule.title}" assessment first`);
  }
  for (const prereq of i.crossModulePrereqs) {
    if (!prereq.satisfied)
      reasons.push(`Master the prerequisite concept "${prereq.conceptName}" first`);
  }

  return reasons.length === 0 ? { state: "open", reasons } : { state: "locked", reasons };
}

// ─── Readiness to assess ──────────────────────────────────────────────────────

export type ReadinessDecision = {
  ready: boolean;
  missing: { name: string; reasons: string[] }[];
};

/** Ready to take the assessment when every module concept meets the mastery rule. */
export function decideReadiness(
  concepts: { name: string; evaluation: ConceptEvaluation }[],
): ReadinessDecision {
  const missing = concepts
    .filter((c) => !c.evaluation.mastered)
    .map((c) => ({ name: c.name, reasons: c.evaluation.reasons }));
  return { ready: missing.length === 0, missing };
}

// ─── Assessment outcome ───────────────────────────────────────────────────────

/** score is null while the item is unanswered. */
export type GradedAssessmentItem = { conceptSlugs: string[]; score: number | null };

export type AssessmentOutcome = {
  outcome: "passed" | "not_yet" | "incomplete";
  overall: number;
  perConcept: { slug: string; mean: number; items: number }[];
  /** Concepts whose mean is below the pass mean. */
  weakConcepts: string[];
};

/**
 * Passed needs the overall mean at or above passMean AND every concept's mean at or above
 * conceptFloor. An item covering several concepts counts toward each concept's mean.
 * Any unanswered item (or no items at all) makes the outcome "incomplete".
 */
export function decideAssessmentOutcome(
  items: GradedAssessmentItem[],
  r: PassRules,
): AssessmentOutcome {
  const answered = items.filter(
    (i): i is { conceptSlugs: string[]; score: number } => i.score !== null,
  );

  const totals = new Map<string, { sum: number; items: number }>();
  for (const item of answered) {
    for (const slug of new Set(item.conceptSlugs)) {
      const t = totals.get(slug) ?? { sum: 0, items: 0 };
      t.sum += item.score;
      t.items += 1;
      totals.set(slug, t);
    }
  }
  const perConcept = [...totals].map(([slug, t]) => ({
    slug,
    mean: t.sum / t.items,
    items: t.items,
  }));
  const overall =
    answered.length === 0 ? 0 : answered.reduce((sum, i) => sum + i.score, 0) / answered.length;
  const weakConcepts = perConcept.filter((c) => !atLeast(c.mean, r.passMean)).map((c) => c.slug);

  if (items.length === 0 || answered.length < items.length) {
    return { outcome: "incomplete", overall, perConcept, weakConcepts };
  }
  const passed =
    atLeast(overall, r.passMean) && perConcept.every((c) => atLeast(c.mean, r.conceptFloor));
  return { outcome: passed ? "passed" : "not_yet", overall, perConcept, weakConcepts };
}

// ─── Retake ───────────────────────────────────────────────────────────────────

export type RetakeInput = {
  now: Date;
  retakeAvailableAt: Date;
  prescription: { conceptId: string; name: string; newWrittenAttempts: number }[];
  readiness: ReadinessDecision;
};

/** "3 h 5 min", "42 min", "less than a minute". Rounds up so the wait is never understated. */
export function formatWait(ms: number): string {
  const totalMinutes = Math.ceil(ms / 60_000);
  if (totalMinutes <= 0) return "less than a minute";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}

/** A retake needs the cooldown over, every prescribed concept re-answered in writing, and readiness. */
export function decideRetake(i: RetakeInput): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];

  const waitMs = i.retakeAvailableAt.getTime() - i.now.getTime();
  if (waitMs > 0) reasons.push(`The retake opens in ${formatWait(waitMs)}`);

  for (const p of i.prescription) {
    if (p.newWrittenAttempts < 1) {
      reasons.push(
        `Write a new answer about "${p.name}", for example in the prescribed practice set`,
      );
    }
  }

  for (const m of i.readiness.missing) {
    reasons.push(`"${m.name}" is not mastered yet (${m.reasons.join("; ")})`);
  }

  return { allowed: reasons.length === 0, reasons };
}
