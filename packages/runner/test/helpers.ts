import type { Language, RunCase, RunInput } from "../src/protocol.ts";

export const fnCase = (
  index: number,
  args: unknown[],
  expected: unknown,
  extra: Partial<RunCase> = {},
): RunCase => ({ index, visible: true, args, expected, ...extra });

export const stdoutCase = (index: number, expected: string[], visible = true): RunCase => ({
  index,
  visible,
  expected,
});

export const fn = (
  language: Language,
  entry: string,
  code: string,
  cases: RunCase[],
  extra: Partial<RunInput> = {},
): RunInput => ({ language, mode: "function", entry, code, cases, ...extra });

export const prog = (language: Language, code: string, expected: string[] = []): RunInput => ({
  language,
  mode: "stdout",
  code,
  cases: [stdoutCase(0, expected)],
});
