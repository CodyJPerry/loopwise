// How one graded attempt moves a concept's mastery score.
//
// Called by services/mastery.ts once per concept the answered quiz item covers, right after the
// attempt is saved. The result is stored in concept_mastery.score and drives the "weakest to
// strongest" mastery list (and, from Milestone 4, which concepts come back for review).

export type MasteryState = { score: number; attempts: number };

/**
 * @param previous     The concept's current mastery, or null if this is its first graded attempt.
 *                     `score` is 0..1; `attempts` counts graded attempts before this one.
 * @param attemptScore This attempt's grade, 0..1 (multiple choice is exactly 0 or 1; written
 *                     answers are graded by Claude against the rubric, e.g. 0.6 for partial).
 * @returns            The new mastery score. Must be a finite number from 0 to 1.
 */
export function computeMastery(previous: MasteryState | null, attemptScore: number): number {
  const attempt = clamp01(attemptScore);

  // One answer is weak evidence, so a first attempt only moves part of the way from a
  // neutral prior: a correct first answer lands at 0.8, a wrong one at 0.2.
  if (previous === null) return NEUTRAL_PRIOR + FIRST_ATTEMPT_WEIGHT * (attempt - NEUTRAL_PRIOR);

  // Exponential moving average with a fixed weight: recent answers count most, older ones fade
  // geometrically, and the score never jumps straight to 0 or 1. A fixed (not shrinking) weight
  // keeps the score responsive when a well-known concept starts slipping.
  const current = clamp01(previous.score);
  return current + RECENT_ATTEMPT_WEIGHT * (attempt - current);
}

/** Where a concept with no history is assumed to sit before its first answer. */
const NEUTRAL_PRIOR = 0.5;
/** How far a first answer moves the score away from the neutral prior. */
const FIRST_ATTEMPT_WEIGHT = 0.6;
/** Share of the gap between the current score and a new attempt that the attempt closes. */
const RECENT_ATTEMPT_WEIGHT = 0.4;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
