import { describe, expect, it } from "vitest";
import {
  ASSESSMENT_MIX,
  PREDICT_LIMITS,
  checkAssessmentCoverage,
  checkPredictOutputs,
  normalizeOutputLines,
  validate,
  type Quiz,
} from "../src/index";
import * as f from "./fixtures";

const quizOf = (...items: Quiz["items"]): Quiz => ({ module: 1, items });
const check = (
  item: Quiz["items"][number],
  lang: "javascript" | "typescript" | "python" | null = "javascript",
) => checkPredictOutputs(quizOf(item), { topicLanguage: lang });
const predictOf = (item: Quiz["items"][number]) => item.predict!;

describe("normalizeOutputLines", () => {
  it("turns CRLF into LF, trims trailing whitespace per line and drops trailing blank lines", () => {
    expect(normalizeOutputLines("a  \r\nb\t\r\n\r\n  \n")).toEqual(["a", "b"]);
  });

  it("keeps leading whitespace, case and quotes exactly", () => {
    expect(normalizeOutputLines('  Hello "World"\n\tx')).toEqual(['  Hello "World"', "\tx"]);
  });

  it("keeps interior blank lines", () => {
    expect(normalizeOutputLines("a\n\nb\n")).toEqual(["a", "", "b"]);
  });

  it("handles empty input", () => {
    expect(normalizeOutputLines("")).toEqual([]);
    expect(normalizeOutputLines("\n\n")).toEqual([]);
    expect(normalizeOutputLines([])).toEqual([]);
  });

  it("treats an array as one entry per line and applies the same rules", () => {
    expect(normalizeOutputLines(["a  ", "b", "", ""])).toEqual(["a", "b"]);
  });

  it("agrees between the string form and the array form", () => {
    const lines = ["1", "", "  x y ", "z"];
    expect(normalizeOutputLines(lines)).toEqual(normalizeOutputLines(lines.join("\n")));
    expect(normalizeOutputLines(lines.join("\r\n"))).toEqual(
      normalizeOutputLines(lines.join("\n")),
    );
  });
});

describe("quiz schema: predict_output", () => {
  it.each(["javascript", "typescript", "python"] as const)("accepts a valid %s item", (lang) => {
    const result = validate("quiz", quizOf(f.predictItem(lang)));
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("requires predict when kind is predict_output", () => {
    const item = f.predictItem();
    delete item.predict;
    const errors = (validate("quiz", quizOf(item)) as { errors: string[] }).errors.join("\n");
    expect(errors).toContain('/items/0: missing required property "predict"');
  });

  it("forbids options on predict_output", () => {
    const item = {
      ...f.predictItem(),
      options: [
        { text: "a", correct: true },
        { text: "b", correct: false },
      ],
    };
    expect(validate("quiz", quizOf(item)).ok).toBe(false);
  });

  it("enforces 1 to 8 output lines of at most 160 characters", () => {
    const none = f.predictItem();
    predictOf(none).expected_output = [];
    expect(validate("quiz", quizOf(none)).ok).toBe(false);
    const many = f.predictItem();
    predictOf(many).expected_output = Array(9).fill("x");
    expect(validate("quiz", quizOf(many)).ok).toBe(false);
    const wide = f.predictItem();
    predictOf(wide).expected_output = ["x".repeat(161)];
    expect(validate("quiz", quizOf(wide)).ok).toBe(false);
    const ok = f.predictItem();
    predictOf(ok).expected_output = Array(8).fill("x".repeat(160));
    expect(validate("quiz", quizOf(ok)).ok).toBe(true);
  });

  it("rejects extra properties and unknown languages", () => {
    const item = f.predictItem();
    (predictOf(item) as unknown as Record<string, unknown>).extra = 1;
    (predictOf(item) as unknown as Record<string, unknown>).language = "ruby";
    const errors = (validate("quiz", quizOf(item)) as { errors: string[] }).errors.join("\n");
    expect(errors).toContain('unexpected property "extra"');
    expect(errors).toContain("/predict/language: must be one of");
  });
});

describe("checkPredictOutputs", () => {
  it.each(["javascript", "typescript", "python"] as const)("passes a valid %s item", (lang) => {
    expect(check(f.predictItem(lang), lang)).toEqual([]);
  });

  it("ignores quizzes without predict_output", () => {
    expect(checkPredictOutputs(f.quiz(), { topicLanguage: null })).toEqual([]);
  });

  it("rejects predict_output on a topic with no code language", () => {
    expect(check(f.predictItem(), null)).toEqual([
      "quiz item 'p1' is a predict_output but this topic has no code language; use another kind",
    ]);
  });

  it("rejects a language different from the topic's", () => {
    expect(check(f.predictItem("python"), "javascript")[0]).toBe(
      "quiz item 'p1' uses language 'python' but the topic's code language is 'javascript'",
    );
  });

  it("rejects a predict object on another kind and a missing predict object", () => {
    const other = { ...f.predictItem(), kind: "short_answer" as const };
    expect(check(other)[0]).toContain("is short_answer but has a predict object");
    const missing = f.predictItem();
    delete missing.predict;
    expect(check(missing)[0]).toContain("needs a predict object");
  });

  it("rejects options", () => {
    const item = { ...f.predictItem(), options: [{ text: "a", correct: true }] };
    expect(check(item)).toEqual(["quiz item 'p1' is a predict_output and must not have options"]);
  });

  it("enforces the program size and line limits", () => {
    const big = f.predictItem();
    predictOf(big).program = `console.log(1);\n// ${"x".repeat(PREDICT_LIMITS.programBytes)}`;
    expect(check(big).some((e) => e.includes("bytes; the limit is 2048"))).toBe(true);

    const long = f.predictItem();
    predictOf(long).program = Array(26).fill("console.log(1);").join("\n");
    expect(check(long)).toEqual(["quiz item 'p1' program has 26 lines; the limit is 25"]);

    const exact = f.predictItem();
    predictOf(exact).program = Array(25).fill("console.log(1);").join("\n") + "\n";
    predictOf(exact).expected_output = ["1"];
    expect(check(exact)).toEqual([]);
  });

  it.each([
    ["const r = Math.random();", "Math.random"],
    ["console.log(new Date());", "Date"],
    ["console.log(performance.now());", "performance"],
    ["x = input('n')", "input("],
    ["const n = prompt('n');", "prompt("],
    ["import random\nprint(random.randint(1, 3))", "random"],
    ["import time\nprint(time.time())", "time."],
    ["from datetime import datetime", "datetime"],
    ["setTimeout(() => console.log(1), 10);", "setTimeout"],
    ["await Promise.resolve(1);", "await"],
    ["async function f() {}", "async"],
  ])("rejects nondeterminism or input: %s", (program, token) => {
    const item = f.predictItem();
    predictOf(item).program = program;
    expect(check(item).some((e) => e.includes(`uses '${token}'`))).toBe(true);
  });

  it("does not flag words that merely contain a banned token", () => {
    const item = f.predictItem();
    predictOf(item).program =
      "const update = 1;\nconst asyncValue = 2;\nconsole.log(update + asyncValue);";
    predictOf(item).expected_output = ["3"];
    expect(check(item)).toEqual([]);
  });

  it("enforces output line count, width and line breaks", () => {
    const none = f.predictItem();
    predictOf(none).expected_output = [];
    expect(check(none)[0]).toContain("needs 1 to 8 lines but has 0");
    const wide = f.predictItem();
    predictOf(wide).expected_output = ["x".repeat(161)];
    expect(check(wide)[0]).toContain("line 1 is 161 characters; the limit is 160");
    const nl = f.predictItem();
    predictOf(nl).expected_output = ["a\nb"];
    expect(check(nl)[0]).toContain("contains a line break");
  });

  it("requires expected_output to be already normalised", () => {
    const trailing = f.predictItem();
    predictOf(trailing).expected_output = ["1 ", "2", "3"];
    expect(check(trailing)[0]).toContain(
      "no trailing whitespace on a line and no trailing blank lines",
    );
    const blank = f.predictItem();
    predictOf(blank).expected_output = ["1", "2", ""];
    expect(check(blank)[0]).toContain("no trailing blank lines");
    const inner = f.predictItem();
    predictOf(inner).expected_output = ["1", "", "3"];
    expect(check(inner)).toEqual([]);
  });
});

describe("checkAssessmentCoverage with predict_output", () => {
  const slugs = ["closures", "memory-leaks"];
  const code = { topicLanguage: "javascript" } as const;

  /** 10 items: `written` short_answer, then the given predict_output / multiple_choice counts, rest apply. */
  const mixed = (written: number, mc: number, po: number, codeChallenges = 1): Quiz => {
    const template = f.assessmentQuiz().items[0]!;
    const kinds = [
      ...Array(codeChallenges).fill("code_challenge"),
      ...Array(written - codeChallenges).fill("short_answer"),
      ...Array(mc).fill("multiple_choice"),
      ...Array(po).fill("predict_output"),
    ];
    while (kinds.length < 10) kinds.push("apply");
    return {
      module: 1,
      items: kinds.map((kind, i) => ({
        ...template,
        id: `m${i}`,
        kind,
        concepts: [i % 2 === 0 ? "closures" : "memory-leaks"],
      })),
    };
  };

  it("exports the combined recall share", () => {
    expect(ASSESSMENT_MIX.maxRecallShare).toBe(0.3);
  });

  it("accepts exactly 30% multiple_choice plus predict_output (with 70% written)", () => {
    expect(checkAssessmentCoverage(mixed(7, 1, 2), slugs, code)).toEqual([]);
    expect(checkAssessmentCoverage(mixed(7, 2, 1), slugs, code)).toEqual([]);
  });

  it("flags more than 30% multiple_choice plus predict_output", () => {
    const errors = checkAssessmentCoverage(mixed(6, 2, 2), slugs, code);
    expect(errors).toContain(
      "4 of 10 items are multiple_choice, multi_select or predict_output; at most 30% may be",
    );
  });

  it("does not count predict_output as written", () => {
    // 6 written + 4 predict_output: written share is 60%
    const errors = checkAssessmentCoverage(mixed(6, 0, 4), slugs, code);
    expect(errors).toContain(
      "only 6 of 10 items are short_answer, explain_why or code_challenge; at least 70% must be written",
    );
  });

  it("still allows predict_output within the limits on a code topic", () => {
    expect(checkAssessmentCoverage(mixed(7, 0, 3), slugs, code)).toEqual([]);
  });

  it("forbids predict_output on a non-code topic", () => {
    const quiz = mixed(8, 0, 2, 0);
    expect(checkAssessmentCoverage(quiz, slugs)).toEqual([
      "2 items are predict_output but this topic has no code language; use other kinds",
    ]);
    expect(checkAssessmentCoverage(quiz, slugs, { topicLanguage: null })).toHaveLength(1);
  });

  it("keeps the existing multiple_choice cap of 20%", () => {
    expect(checkAssessmentCoverage(mixed(7, 3, 0), slugs, code)).toEqual([
      "3 of 10 items are multiple_choice; at most 20% may be",
    ]);
  });
});
