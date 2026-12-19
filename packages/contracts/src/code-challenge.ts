// Static rules for `code_challenge` quiz items. The harness semantics these rules assume
// (function mode, calls, stdout mode, deep-equal) are documented in docs/PROMPTS.md and implemented
// by packages/runner, which imports the limits below so both sides agree.
import type { CodeCase, CodeChallenge, Quiz, QuizItem } from "./types";

export type CodeLanguage = CodeChallenge["language"];
export type CodeMode = CodeChallenge["mode"];
export type CodeTask = CodeChallenge["task"];

export const CODE_LANGUAGES = [
  "javascript",
  "typescript",
  "python",
] as const satisfies readonly CodeLanguage[];

/** Limits shared by the generation checks and the sandbox runner. */
export const CODE_LIMITS = {
  /** CPU/wall time for one example or test run. */
  testRunMs: 2_000,
  /** Total time for one full submission (all hidden tests). */
  submissionMs: 6_000,
  /** Memory ceiling for the guest runtime. */
  memoryBytes: 64 * 1024 * 1024,
  /** Captured console output cap. */
  outputBytes: 10 * 1024,
  /** Learner code, starter and solution, in UTF-8 bytes. */
  codeBytes: 20 * 1024,
  /** JSON size of one case ({ args, calls, expected }), in UTF-8 bytes. */
  caseBytes: 4 * 1024,
  /** Function mode counts. stdout mode takes exactly one example and one hidden test (no input, so one output). */
  examples: { min: 1, max: 3 },
  tests: { min: 3, max: 8 },
  /** Numbers compare equal when |a - b| <= tolerance * max(1, |a|, |b|). */
  numberTolerance: 1e-9,
} as const;

export interface CodeChallengeCheckOptions {
  /** The topic's code language, or null/undefined when the topic has none (no challenges allowed). */
  topicLanguage?: CodeLanguage | null;
}

const JS_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const PY_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const byteLength = (text: string) => new TextEncoder().encode(text).length;
const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Stable JSON text with sorted object keys, used for equality and size checks. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** True when the value survives JSON exactly: no undefined, functions, NaN or Infinity. */
function isJsonValue(value: unknown): boolean {
  if (value === null) return true;
  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object":
      return Array.isArray(value)
        ? value.every(isJsonValue)
        : Object.values(value as Record<string, unknown>).every(isJsonValue);
    default:
      return false;
  }
}

function caseKey(c: CodeCase): string {
  return canonical({ args: c.args, calls: c.calls ?? null, expected: c.expected });
}

function checkCase(label: string, c: CodeCase, mode: CodeMode): string[] {
  const errors: string[] = [];
  const body =
    c.calls === undefined
      ? { args: c.args, expected: c.expected }
      : { args: c.args, calls: c.calls, expected: c.expected };
  if (!isJsonValue(body)) {
    errors.push(
      `${label} has values that are not plain JSON (no undefined, NaN, Infinity or functions)`,
    );
    return errors;
  }
  const size = byteLength(JSON.stringify(body));
  if (size > CODE_LIMITS.caseBytes) {
    errors.push(`${label} is ${size} bytes of JSON; the limit is ${CODE_LIMITS.caseBytes}`);
  }
  if (!c.name || c.name.trim() === "") errors.push(`${label} needs a name`);

  if (mode === "stdout") {
    if (c.args.length > 0)
      errors.push(`${label} has args but the challenge is stdout mode; use args: []`);
    if (c.calls !== undefined)
      errors.push(`${label} has calls but the challenge is stdout mode; remove calls`);
    if (!Array.isArray(c.expected) || !c.expected.every((line) => typeof line === "string")) {
      errors.push(
        `${label} must have expected as an array of output lines (strings) in stdout mode`,
      );
    }
  } else if (c.calls !== undefined) {
    if (c.calls.length === 0)
      errors.push(`${label} has an empty calls list; remove calls or add at least one call`);
    if (!Array.isArray(c.expected) || c.expected.length !== c.calls.length) {
      errors.push(
        `${label} has ${c.calls.length} calls so expected must be an array of ${c.calls.length} results` +
          (Array.isArray(c.expected) ? ` but has ${c.expected.length}` : ""),
      );
    }
  }
  return errors;
}

/** Whole-word occurrence of an identifier (so `count` does not match `counter`). */
function mentionsIdentifier(code: string, name: string): boolean {
  const escaped = name.replace(/[$]/g, "\\$");
  return new RegExp(`(^|[^A-Za-z0-9_$])${escaped}($|[^A-Za-z0-9_$])`).test(code);
}

function checkChallenge(
  item: QuizItem,
  code: CodeChallenge,
  topicLanguage: CodeLanguage | null,
): string[] {
  const label = `quiz item '${item.id}'`;
  const errors: string[] = [];

  if (code.language !== topicLanguage) {
    errors.push(
      `${label} uses language '${code.language}' but the topic's code language is '${topicLanguage}'`,
    );
  }

  if (code.mode === "function") {
    const identifier = code.language === "python" ? PY_IDENTIFIER : JS_IDENTIFIER;
    if (!identifier.test(code.entry)) {
      errors.push(`${label} entry '${code.entry}' is not a valid ${code.language} identifier`);
    } else {
      if (!mentionsIdentifier(code.starter, code.entry)) {
        errors.push(`${label} starter code does not define the entry '${code.entry}'`);
      }
      if (!mentionsIdentifier(code.solution, code.entry)) {
        errors.push(`${label} solution does not define the entry '${code.entry}'`);
      }
    }
  } else if (code.entry !== "") {
    errors.push(`${label} is stdout mode so entry must be an empty string, not '${code.entry}'`);
  }

  for (const field of ["starter", "solution"] as const) {
    if (code[field].trim() === "") errors.push(`${label} ${field} is empty`);
    const size = byteLength(code[field]);
    if (size > CODE_LIMITS.codeBytes) {
      errors.push(`${label} ${field} is ${size} bytes; the limit is ${CODE_LIMITS.codeBytes}`);
    }
  }
  if (squash(code.starter) === squash(code.solution)) {
    errors.push(
      code.task === "fix"
        ? `${label} is a fix task but the starter is identical to the solution; plant a bug in the starter`
        : `${label} starter is identical to the solution; the starter must leave the work to the learner`,
    );
  }

  const { examples, tests } = CODE_LIMITS;
  const stdout = code.mode === "stdout";
  const exampleRange = stdout ? { min: 1, max: 1 } : examples;
  const testRange = stdout ? { min: 1, max: 1 } : tests;
  const rangeText = (r: { min: number; max: number }) =>
    r.min === r.max ? `exactly ${r.min}` : `${r.min} to ${r.max}`;
  if (code.examples.length < exampleRange.min || code.examples.length > exampleRange.max) {
    errors.push(
      `${label} needs ${rangeText(exampleRange)} examples but has ${code.examples.length}`,
    );
  }
  if (code.tests.length < testRange.min || code.tests.length > testRange.max) {
    errors.push(`${label} needs ${rangeText(testRange)} hidden tests but has ${code.tests.length}`);
  }

  const seen = new Map<string, string>();
  const cases: [string, CodeCase][] = [
    ...code.examples.map((c, i): [string, CodeCase] => [`${label} example ${i + 1}`, c]),
    ...code.tests.map((c, i): [string, CodeCase] => [`${label} hidden test ${i + 1}`, c]),
  ];
  for (const [caseLabel, c] of cases) {
    errors.push(...checkCase(caseLabel, c, code.mode));
    if (stdout) continue; // a program with no input has one output, so cases cannot differ
    const key = caseKey(c);
    const earlier = seen.get(key);
    if (earlier)
      errors.push(
        `${caseLabel} repeats ${earlier.replace(`${label} `, "")}; every example and test must differ`,
      );
    else seen.set(key, caseLabel);
  }
  if (stdout) {
    const shown = code.examples[0]?.expected;
    const full = code.tests[0]?.expected;
    if (
      Array.isArray(shown) &&
      Array.isArray(full) &&
      !shown.every((line, i) => full[i] === line)
    ) {
      errors.push(
        `${label} example output must be the same as, or the first lines of, the hidden test output`,
      );
    }
  }
  const testNames = code.tests.map((t) => t.name.trim().toLowerCase());
  if (new Set(testNames).size !== testNames.length) {
    errors.push(`${label} hidden tests need distinct names`);
  }

  // The answer and rubric grade the explanation of why the solution works, not the code itself.
  const answer = squash(item.answer);
  const stripFence = (text: string) => squash(text.replace(/^```[\w-]*\n?|```$/g, ""));
  if (answer === squash(code.solution) || stripFence(item.answer) === squash(code.solution)) {
    errors.push(
      `${label} answer repeats the solution code; it must explain why the solution works`,
    );
  } else if (/^```[\s\S]*```$/.test(item.answer.trim())) {
    errors.push(
      `${label} answer is only a code block; it must explain in prose why the solution works`,
    );
  }
  return errors;
}

/**
 * Static checks for code_challenge items (no code is executed here; `packages/runner` verifies that
 * each reference solution passes its examples and tests and that the starter does not).
 */
export function checkCodeChallenges(quiz: Quiz, options: CodeChallengeCheckOptions = {}): string[] {
  const topicLanguage = options.topicLanguage ?? null;
  const errors: string[] = [];
  for (const item of quiz.items) {
    const label = `quiz item '${item.id}'`;
    if (item.kind !== "code_challenge") {
      if (item.code !== undefined) {
        errors.push(
          `${label} is ${item.kind} but has a code object; only code_challenge items may have code`,
        );
      }
      continue;
    }
    if (topicLanguage === null) {
      errors.push(
        `${label} is a code_challenge but this topic has no code language; use another kind`,
      );
      continue;
    }
    if (item.code === undefined) {
      errors.push(`${label} is a code_challenge and needs a code object`);
      continue;
    }
    errors.push(...checkChallenge(item, item.code, topicLanguage));
  }
  return errors;
}
