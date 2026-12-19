// Adapter from the generation contract (`CodeChallenge`) to a sandbox request. Parent side only.
import type { CodeChallenge, CodeCase } from "contracts";
import type { Reveal, RunCase, RunInput } from "./protocol.ts";

export type ChallengeSelection = "examples" | "tests" | "all";

const toCase = (c: CodeCase, index: number, visible: boolean): RunCase => ({
  index,
  visible,
  name: c.name,
  args: c.args,
  ...(c.calls ? { calls: c.calls } : {}),
  expected: c.expected,
});

/**
 * Cases are numbered examples first (0..n-1), then hidden tests (n..). Run uses "examples",
 * Check and grading use "tests" (or "all" to verify a reference solution).
 */
export function challengeRunInput(
  challenge: CodeChallenge,
  code: string,
  selection: ChallengeSelection,
  reveal?: Reveal,
): RunInput {
  const examples = challenge.examples.map((c, i) => toCase(c, i, true));
  const tests = challenge.tests.map((c, i) => toCase(c, challenge.examples.length + i, false));
  return {
    language: challenge.language,
    mode: challenge.mode,
    entry: challenge.mode === "function" ? challenge.entry : undefined,
    code,
    cases:
      selection === "examples" ? examples : selection === "tests" ? tests : [...examples, ...tests],
    ...(reveal ? { reveal } : {}),
  };
}
