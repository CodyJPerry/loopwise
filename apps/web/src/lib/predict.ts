// Client-safe helpers for predict_output questions. The contracts package has the real normaliser,
// but it pulls in Ajv, which must not reach the browser; `printedLines` mirrors it (a test keeps
// the two in step).
import type { PredictAttemptDetails } from "@/server/services/attempts";
import type { LearnerPredictView } from "@/server/services/quizzes";

/** What the console strip pretends to run: decoration, so the answer reads as program output. */
export const PREDICT_RUN_COMMAND: Record<LearnerPredictView["language"], string> = {
  javascript: "node program.js",
  typescript: "node program.ts",
  python: "python3 program.py",
};

/** Same rules as contracts' normalizeOutputLines: LF, no trailing spaces, no trailing blank lines. */
export function printedLines(typed: string): string[] {
  const lines = typed
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/u, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** How many output lines the typed answer has, as the grader will count them. */
export const countPrintedLines = (typed: string): number => printedLines(typed).length;

export type PredictRowStatus = "match" | "differs" | "missing" | "extra";

export type PredictRow = {
  number: number;
  got: string | null;
  expected: string | null;
  status: PredictRowStatus;
};

/** Names each comparison row, so the result never relies on colour to say what went wrong. */
export function predictLineRows(lines: PredictAttemptDetails["lines"]): PredictRow[] {
  return lines.map((line, i) => ({
    number: i + 1,
    got: line.got,
    expected: line.expected,
    status: line.match
      ? "match"
      : line.got === null
        ? "missing"
        : line.expected === null
          ? "extra"
          : "differs",
  }));
}
