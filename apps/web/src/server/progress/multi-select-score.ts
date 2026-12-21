// Deterministic score for `multi_select` ("select all that apply") answers. No model call.
// Score = max(0, (correct picks - wrong picks) / number of correct options), rounded to 2 decimals:
// a perfect answer scores 1, and picking everything scores (k - w) / k, which is low.

export type MultiSelectScore = {
  score: number;
  correctPicks: number;
  wrongPicks: number;
  correctCount: number;
  exact: boolean;
};

/** `correct[i]` says whether option i is right; `picked` holds the learner's option indexes. */
export function scoreMultiSelect(
  correct: readonly boolean[],
  picked: readonly number[],
): MultiSelectScore {
  const chosen = new Set(picked);
  const correctCount = correct.filter(Boolean).length;
  let correctPicks = 0;
  let wrongPicks = 0;
  for (const index of chosen) {
    if (correct[index]) correctPicks += 1;
    else wrongPicks += 1;
  }
  const raw = correctCount === 0 ? 0 : (correctPicks - wrongPicks) / correctCount;
  const score = Math.round(Math.max(0, raw) * 100) / 100;
  return {
    score,
    correctPicks,
    wrongPicks,
    correctCount,
    exact: correctPicks === correctCount && wrongPicks === 0,
  };
}

/**
 * Why a set of picks cannot be graded, or null when it can: it must be non-empty, unique and in
 * range for `optionCount` options.
 */
export function multiSelectPickError(
  picked: readonly number[],
  optionCount: number,
): string | null {
  if (picked.length === 0) return "Pick at least one option.";
  if (new Set(picked).size !== picked.length) return "Pick each option at most once.";
  if (picked.some((i) => !Number.isInteger(i) || i < 0 || i >= optionCount)) {
    return "Pick only from the listed options.";
  }
  return null;
}
