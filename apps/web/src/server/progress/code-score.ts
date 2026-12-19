// Score for a code challenge submission: the hidden tests (authoritative, run by the server)
// and the graded written explanation combine into one 0..1 score. Pure, so the boundaries can be
// tested exactly.
//
//   all hidden tests pass:  score = 0.6 + 0.4 * explanation
//   otherwise:              score = min(0.5, 0.6 * (passed / total) + 0.4 * explanation)
//
// Working code is therefore required to reach the 0.8 mastery threshold (a perfect explanation
// of failing code tops out at 0.5), and a weak explanation of working code lands between 0.6
// and 0.8. A submission whose tests could not finish counts as zero passed.

export const PASS_BASE = 0.6;
export const EXPLANATION_WEIGHT = 0.4;
export const FAILING_CAP = 0.5;

export type CodeScoreParts = {
  passed: number;
  total: number;
  testFraction: number;
  explanation: number;
  allPassed: boolean;
};

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

export function codeChallengeScore(input: {
  passed: number;
  total: number;
  /** 0..1 from the explanation grader. */
  explanation: number;
}): { score: number; parts: CodeScoreParts } {
  const total = Math.max(0, Math.floor(input.total));
  const passed = Math.min(total, Math.max(0, Math.floor(input.passed)));
  const explanation = clamp01(input.explanation);
  const testFraction = total === 0 ? 0 : passed / total;
  const allPassed = total > 0 && passed === total;
  const score = allPassed
    ? PASS_BASE + EXPLANATION_WEIGHT * explanation
    : Math.min(FAILING_CAP, PASS_BASE * testFraction + EXPLANATION_WEIGHT * explanation);
  // Round away float noise (0.6 + 0.4 * 0.5 is 0.8 exactly for the threshold comparison).
  const rounded = Math.round(score * 1e9) / 1e9;
  return { score: rounded, parts: { passed, total, testFraction, explanation, allPassed } };
}
