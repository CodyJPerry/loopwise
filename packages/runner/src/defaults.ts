// Parent-side defaults that come from the shared contract, so the generation checks and the
// sandbox agree on the same numbers. (The child never imports this file.)
import { CODE_LIMITS } from "contracts";
import type { Limits } from "./protocol.ts";

export const DEFAULT_LIMITS: Limits = {
  caseMs: CODE_LIMITS.testRunMs,
  totalMs: CODE_LIMITS.submissionMs,
  memoryBytes: CODE_LIMITS.memoryBytes,
  outputBytes: CODE_LIMITS.outputBytes,
  codeBytes: CODE_LIMITS.codeBytes,
  resultChars: 64 * 1024,
};

/** Numbers match when |a - b| <= tolerance * max(1, |a|, |b|). */
export const NUMBER_TOLERANCE: number = CODE_LIMITS.numberTolerance;
