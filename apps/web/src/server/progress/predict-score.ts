// Deterministic grading for `predict_output` items: the learner types what the program prints and
// is compared line by line with the sandbox-verified expected output. No model call. Both sides go
// through `normalizeOutputLines` from contracts, the same normaliser generation verified against.
import { normalizeOutputLines } from "contracts";

/** Most a partial answer can score, so it can never reach PASSING_SCORE (0.7). */
export const PREDICT_PARTIAL_MAX = 0.5;

/** One row of the "yours against the real output" comparison. Null means that side has no line. */
export type PredictLineComparison = { expected: string | null; got: string | null; match: boolean };

export type PredictScore = {
  score: number;
  /** Expected lines the learner matched in place. */
  matched: number;
  /** Expected line count. */
  total: number;
  exact: boolean;
  /** One row per line of the longer side, in order. */
  lines: PredictLineComparison[];
};

/**
 * 1.0 when the normalised answer equals the expected output exactly (same lines, no extra ones).
 * Otherwise PREDICT_PARTIAL_MAX * (expected lines matched in place / expected line count), so extra
 * lines cost the exact-match credit but never count as matches themselves.
 */
export function scorePredictOutput(expected: readonly string[], typed: string): PredictScore {
  const want = normalizeOutputLines(expected);
  const got = normalizeOutputLines(typed);
  const rowCount = Math.max(want.length, got.length);
  const lines: PredictLineComparison[] = Array.from({ length: rowCount }, (_, i) => {
    const e = want[i] ?? null;
    const g = got[i] ?? null;
    return { expected: e, got: g, match: e !== null && e === g };
  });
  const matched = lines.filter((l) => l.match).length;
  const total = want.length;
  const exact = got.length === want.length && matched === total;
  const score = exact ? 1 : total === 0 ? 0 : (PREDICT_PARTIAL_MAX * matched) / total;
  return { score, matched, total, exact, lines };
}

/** True when the typed text has no output lines at all after normalising (nothing to grade). */
export const isBlankOutput = (typed: string) => normalizeOutputLines(typed).length === 0;
