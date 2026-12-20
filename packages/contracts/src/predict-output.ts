// `predict_output` items: a short deterministic program plus the exact lines it prints. The sandbox
// verifies expected_output at generation time, and the app grades the learner's text by exact line
// comparison after normalizeOutputLines, so both sides must use this one normaliser.
import type { CodeLanguage } from "./code-challenge";
import type { Quiz } from "./types";

export const PREDICT_LIMITS = {
  /** UTF-8 bytes of `program`. */
  programBytes: 2 * 1024,
  programLines: 25,
  outputLines: { min: 1, max: 8 },
  /** Characters per expected output line. */
  lineChars: 160,
} as const;

/**
 * The single normaliser for program output and for what a learner types:
 * CRLF becomes LF, trailing whitespace is trimmed from every line, trailing blank lines are dropped.
 * Leading whitespace, case and quotes are kept exactly. A string is split on newlines; an array is
 * treated as one entry per line (entries are joined first, so an entry containing a newline cannot
 * hide a line break). Equivalent to the sandbox runner's stdout normalisation.
 */
export function normalizeOutputLines(input: string | readonly string[]): string[] {
  const text = typeof input === "string" ? input : input.join("\n");
  const lines = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/u, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export interface PredictOutputCheckOptions {
  /** The topic's code language, or null/undefined when the topic has none (no predict_output allowed). */
  topicLanguage?: CodeLanguage | null;
}

/**
 * Tokens that make output vary between runs or need input. Heuristic and deliberately blunt: a
 * rejected program is rewritten by the model, which is cheaper than shipping a flaky question.
 */
const NONDETERMINISM: readonly [RegExp, string][] = [
  [/\bMath\.random\b/, "Math.random"],
  [/\bDate\b/, "Date"],
  [/\bperformance\b/, "performance"],
  [/\binput\s*\(/, "input("],
  [/\bprompt\s*\(/, "prompt("],
  [/\brandom\b/i, "random"],
  [/\btime\./, "time."],
  [/\bdatetime\b/, "datetime"],
  [/\bsetTimeout\b/, "setTimeout"],
  [/\bsetInterval\b/, "setInterval"],
  [/\bawait\b/, "await"],
  [/\basync\b/, "async"],
  [/\bprocess\.(argv|env|stdin)\b/, "process.argv/env/stdin"],
  [/\bos\.(environ|urandom|getpid)\b/, "os.environ/urandom/getpid"],
];

const byteLength = (text: string) => new TextEncoder().encode(text).length;

/** Static checks for predict_output items; the sandbox verifies the output separately. */
export function checkPredictOutputs(quiz: Quiz, options: PredictOutputCheckOptions = {}): string[] {
  const topicLanguage = options.topicLanguage ?? null;
  const errors: string[] = [];

  for (const item of quiz.items) {
    const label = `quiz item '${item.id}'`;
    if (item.kind !== "predict_output") {
      if (item.predict !== undefined) {
        errors.push(
          `${label} is ${item.kind} but has a predict object; only predict_output items may have predict`,
        );
      }
      continue;
    }
    if (topicLanguage === null) {
      errors.push(
        `${label} is a predict_output but this topic has no code language; use another kind`,
      );
      continue;
    }
    const predict = item.predict;
    if (predict === undefined) {
      errors.push(`${label} is a predict_output and needs a predict object`);
      continue;
    }
    if (item.options !== undefined) {
      errors.push(`${label} is a predict_output and must not have options`);
    }
    if (predict.language !== topicLanguage) {
      errors.push(
        `${label} uses language '${predict.language}' but the topic's code language is '${topicLanguage}'`,
      );
    }

    const program = predict.program;
    if (program.trim() === "") errors.push(`${label} program is empty`);
    const bytes = byteLength(program);
    if (bytes > PREDICT_LIMITS.programBytes) {
      errors.push(
        `${label} program is ${bytes} bytes; the limit is ${PREDICT_LIMITS.programBytes}`,
      );
    }
    const lineCount = program.replace(/\s+$/u, "").split("\n").length;
    if (lineCount > PREDICT_LIMITS.programLines) {
      errors.push(
        `${label} program has ${lineCount} lines; the limit is ${PREDICT_LIMITS.programLines}`,
      );
    }
    for (const [pattern, name] of NONDETERMINISM) {
      if (pattern.test(program)) {
        errors.push(
          `${label} program uses '${name}', which can make the output vary or needs input; write a deterministic program`,
        );
      }
    }

    const lines = predict.expected_output;
    const { min, max } = PREDICT_LIMITS.outputLines;
    if (lines.length < min || lines.length > max) {
      errors.push(`${label} expected_output needs ${min} to ${max} lines but has ${lines.length}`);
    }
    lines.forEach((line, i) => {
      if (line.length > PREDICT_LIMITS.lineChars) {
        errors.push(
          `${label} expected_output line ${i + 1} is ${line.length} characters; the limit is ${PREDICT_LIMITS.lineChars}`,
        );
      }
      if (/[\r\n]/.test(line)) {
        errors.push(
          `${label} expected_output line ${i + 1} contains a line break; use one array entry per printed line`,
        );
      }
    });
    const normalized = normalizeOutputLines(lines);
    if (normalized.length !== lines.length || normalized.some((line, i) => line !== lines[i])) {
      errors.push(
        `${label} expected_output must have no trailing whitespace on a line and no trailing blank lines; learners are compared after those are trimmed`,
      );
    }
  }
  return errors;
}
