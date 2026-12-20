// Generation-time verification of `predict_output` items: the program runs twice in the sandbox
// (stdout mode) and the item is accepted only when both runs finish cleanly, agree with each other
// and print exactly `expected_output` after the shared normaliser. Failures are retry-ready error
// strings that join the stage's one retry; a sandbox fault fails the stage (ServiceError), as for
// code challenges. Uses the same worker pool as verifyCodeChallenges.
import {
  checkPredictOutputs,
  normalizeOutputLines,
  type CodeLanguage,
  type PredictOutput,
  type Quiz,
} from "contracts";
import type { RunInput, RunResult } from "runner";
import { runOrThrow, type CodeRunner } from "./verify-code";

/** Runs per item: two, so output that changes between runs is caught before a learner sees it. */
export const PREDICT_VERIFY_RUNS = 2;

/**
 * Printed after the program, as its last line. Verification requires it to be the final output
 * line, so a program that stops early (an uncaught error the engine does not report, an exit call)
 * fails even when the lines it printed before stopping happen to match.
 */
export const END_MARKER = "__loopwise_end_of_program__";

const endMarkerLine = (language: PredictOutput["language"]) =>
  language === "python" ? `print("${END_MARKER}")` : `;console.log("${END_MARKER}");`;

/**
 * A stdout-mode request: the program plus the end marker, with the expected lines (and the marker)
 * as the single visible case.
 */
export function predictRunInput(predict: PredictOutput): RunInput {
  return {
    language: predict.language,
    mode: "stdout",
    code: `${predict.program}\n${endMarkerLine(predict.language)}`,
    cases: [
      {
        index: 0,
        visible: true,
        name: "output",
        args: [],
        expected: [...predict.expected_output, END_MARKER],
      },
    ],
  };
}

const showLines = (lines: readonly string[]) => JSON.stringify(lines);

/** Why a run did not finish cleanly, or null when it did. */
function runFault(result: RunResult): string | null {
  const caseError = result.results.find((r) => r.error)?.error;
  if (result.status === "ok" && !caseError) return null;
  const detail = caseError ?? result.error;
  return result.status === "ok" || result.status === "error"
    ? `raised an uncaught error${detail ? ` (${detail})` : ""}`
    : `was stopped (${result.status})${detail ? `: ${detail}` : ""}`;
}

/** Errors for one item, given its runs. Exported for tests. */
export function predictErrors(
  label: string,
  predict: PredictOutput,
  runs: readonly RunResult[],
): string[] {
  for (const run of runs) {
    const fault = runFault(run);
    if (fault) {
      return [
        `${label}: the program ${fault}. Every predict_output program must run to the end; when an error is the point of the question, catch it and print its name (e.name in JavaScript, type(e).__name__ in Python)`,
      ];
    }
  }
  const printed = runs.map((r) => normalizeOutputLines(r.stdout));
  if (printed.some((lines) => lines.at(-1) !== END_MARKER)) {
    return [
      `${label}: the program stopped before reaching its last line (an uncaught error or an exit). Every predict_output program must run to the end; when an error is the point of the question, catch it and print its name (e.name in JavaScript, type(e).__name__ in Python)`,
    ];
  }
  const outputs = printed.map((lines) => normalizeOutputLines(lines.slice(0, -1)));
  const first = outputs[0] ?? [];
  if (outputs.some((o) => showLines(o) !== showLines(first))) {
    return [
      `${label}: the program printed different output on two runs (${outputs.map(showLines).join(" then ")}); write a deterministic program`,
    ];
  }
  const expected = normalizeOutputLines(predict.expected_output);
  if (showLines(first) !== showLines(expected)) {
    return [
      `${label} says the output is ${showLines(expected)}, but the program prints ${showLines(first)}. Fix the program, the expected output and the explanation together.`,
    ];
  }
  return [];
}

/**
 * Verifies every predict_output item in the quiz. Items that fail the static checks
 * (`checkPredictOutputs`: wrong language, size limits, nondeterministic tokens) are not sent to the
 * sandbox; their static errors already reach the retry.
 */
export async function verifyPredictOutputs(
  quiz: Quiz,
  runner: CodeRunner,
  options: { topicLanguage: CodeLanguage | null },
): Promise<string[]> {
  const errors: string[] = [];
  for (const item of quiz.items) {
    if (item.kind !== "predict_output" || !item.predict) continue;
    const alone: Quiz = { ...quiz, items: [item] };
    if (checkPredictOutputs(alone, { topicLanguage: options.topicLanguage }).length > 0) continue;
    const input = predictRunInput(item.predict);
    const runs: RunResult[] = [];
    for (let i = 0; i < PREDICT_VERIFY_RUNS; i++) {
      runs.push(await runOrThrow(runner, input, "predict-the-output programs"));
    }
    errors.push(...predictErrors(`Item ${item.id}`, item.predict, runs));
  }
  return errors;
}

/** Count of predict_output items, for logs and stage checks. */
export const predictOutputCount = (quiz: Quiz) =>
  quiz.items.filter((i) => i.kind === "predict_output").length;
