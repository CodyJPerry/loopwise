import { describe, expect, it } from "vitest";
import {
  checkAssessmentCoverage,
  checkCodeChallenges,
  validate,
  ASSESSMENT_MIX,
  CODE_LIMITS,
  type Quiz,
} from "../src/index";
import * as f from "./fixtures";

const quizOf = (...items: Quiz["items"]): Quiz => ({ module: 1, items });
const check = (
  item: Quiz["items"][number],
  lang: "javascript" | "typescript" | "python" | null = "javascript",
) => checkCodeChallenges(quizOf(item), { topicLanguage: lang });
const codeOf = (item: Quiz["items"][number]) => item.code!;

describe("quiz schema: code_challenge", () => {
  it.each(["javascript", "typescript", "python"] as const)(
    "accepts a valid %s challenge",
    (lang) => {
      const result = validate("quiz", quizOf(f.codeItem(lang)));
      expect(result.ok ? [] : result.errors).toEqual([]);
    },
  );

  it("accepts a stdout-mode challenge", () => {
    const result = validate("quiz", quizOf(f.stdoutItem()));
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("requires code when kind is code_challenge", () => {
    const item = f.codeItem();
    delete item.code;
    const result = validate("quiz", quizOf(item));
    expect(result.ok ? "" : result.errors.join("\n")).toContain(
      '/items/0: missing required property "code"',
    );
  });

  it("rejects an unknown language, mode and extra case properties", () => {
    const item = f.codeItem();
    const code = codeOf(item) as unknown as Record<string, unknown>;
    code.language = "ruby";
    code.mode = "repl";
    (codeOf(item).tests[0] as unknown as Record<string, unknown>).hidden = true;
    const errors = (validate("quiz", quizOf(item)) as { errors: string[] }).errors.join("\n");
    expect(errors).toContain("/items/0/code/language: must be one of");
    expect(errors).toContain("/items/0/code/mode: must be one of");
    expect(errors).toContain('unexpected property "hidden"');
  });

  it("enforces 1 to 3 examples and at least 1 test (3 to 8 in function mode is a semantic check)", () => {
    const item = f.codeItem();
    codeOf(item).examples = [];
    codeOf(item).tests = [];
    const errors = (validate("quiz", quizOf(item)) as { errors: string[] }).errors.join("\n");
    expect(errors).toContain("/items/0/code/examples");
    expect(errors).toContain("/items/0/code/tests");
  });

  it("allows any JSON value as expected", () => {
    const item = f.codeItem();
    for (const expected of [1, "s", true, null, [1], { a: 1 }]) {
      codeOf(item).tests[0] = { name: "t", args: [], expected };
      expect(validate("quiz", quizOf(item)).ok).toBe(true);
    }
  });
});

describe("checkCodeChallenges", () => {
  it.each(["javascript", "typescript", "python"] as const)(
    "passes a valid %s challenge",
    (lang) => {
      expect(check(f.codeItem(lang), lang)).toEqual([]);
    },
  );

  it("passes a valid stdout fix challenge", () => {
    expect(check(f.stdoutItem())).toEqual([]);
  });

  it("ignores quizzes with no challenges", () => {
    expect(checkCodeChallenges(f.quiz(), { topicLanguage: null })).toEqual([]);
  });

  it("rejects a challenge on a topic with no code language", () => {
    expect(check(f.codeItem(), null)[0]).toContain("this topic has no code language");
  });

  it("rejects a language different from the topic's", () => {
    expect(check(f.codeItem("python"), "javascript")[0]).toBe(
      "quiz item 'k1' uses language 'python' but the topic's code language is 'javascript'",
    );
  });

  it("rejects a code object on a non-challenge item", () => {
    const item = { ...f.codeItem(), kind: "short_answer" as const };
    expect(check(item)[0]).toContain("is short_answer but has a code object");
  });

  it("rejects a code_challenge without a code object", () => {
    const item = f.codeItem();
    delete item.code;
    expect(check(item)[0]).toContain("needs a code object");
  });

  it("requires a valid entry that appears in starter and solution", () => {
    const bad = f.codeItem();
    codeOf(bad).entry = "make-counter";
    expect(check(bad)[0]).toContain("not a valid javascript identifier");

    const missing = f.codeItem();
    codeOf(missing).starter = "function other() {}";
    codeOf(missing).solution = "function other() {}";
    const errors = check(missing);
    expect(errors).toContain("quiz item 'k1' starter code does not define the entry 'makeCounter'");
    expect(errors).toContain("quiz item 'k1' solution does not define the entry 'makeCounter'");
  });

  it("matches the entry as a whole word", () => {
    const item = f.codeItem();
    codeOf(item).entry = "count";
    codeOf(item).starter = "function counter() {}";
    expect(
      check(item).some((e) => e.includes("starter code does not define the entry 'count'")),
    ).toBe(true);
  });

  it("allows $ in JavaScript entries but not in Python", () => {
    const js = f.codeItem();
    codeOf(js).entry = "$counter";
    codeOf(js).starter = "const $counter = () => {};";
    codeOf(js).solution = "const $counter = () => 1;";
    expect(check(js)).toEqual([]);
    const py = f.codeItem("python");
    codeOf(py).entry = "$counter";
    expect(check(py, "python")[0]).toContain("not a valid python identifier");
  });

  it("requires an empty entry in stdout mode", () => {
    const item = f.stdoutItem();
    codeOf(item).entry = "main";
    expect(check(item)[0]).toContain("stdout mode so entry must be an empty string");
  });

  it("takes exactly one example and one hidden test in stdout mode", () => {
    const item = f.stdoutItem();
    codeOf(item).tests.push({ name: "again", args: [], expected: ["1", "2", "3"] });
    codeOf(item).examples.push({ name: "more", args: [], expected: ["1"] });
    const errors = check(item).join("\n");
    expect(errors).toContain("needs exactly 1 examples but has 2");
    expect(errors).toContain("needs exactly 1 hidden tests but has 2");
  });

  it("requires the stdout example to be the hidden output or its first lines", () => {
    const item = f.stdoutItem();
    codeOf(item).examples[0]!.expected = ["1", "2"];
    expect(check(item)).toEqual([]);
    codeOf(item).examples[0]!.expected = ["1", "9"];
    expect(check(item)[0]).toContain("example output must be the same as, or the first lines of");
  });

  it("rejects args, calls and non-string expected in stdout mode", () => {
    const item = f.stdoutItem();
    codeOf(item).examples[0] = { name: "x", args: [1], calls: [[]], expected: [1] };
    const errors = check(item).join("\n");
    expect(errors).toContain("has args but the challenge is stdout mode");
    expect(errors).toContain("has calls but the challenge is stdout mode");
    expect(errors).toContain("expected as an array of output lines (strings)");
  });

  it("requires expected to match the number of calls", () => {
    const item = f.codeItem();
    codeOf(item).tests[0] = { name: "t", args: [], calls: [[], []], expected: [1] };
    expect(check(item)[0]).toBe(
      "quiz item 'k1' hidden test 1 has 2 calls so expected must be an array of 2 results but has 1",
    );
    codeOf(item).tests[0] = { name: "t", args: [], calls: [[]], expected: 5 };
    expect(check(item)[0]).toContain("expected must be an array of 1 results");
  });

  it("rejects a fix task whose starter equals the solution, ignoring whitespace", () => {
    const item = f.stdoutItem();
    codeOf(item).starter = codeOf(item).solution.replace(/\n/g, "\n  ");
    expect(check(item)[0]).toContain("is a fix task but the starter is identical to the solution");
  });

  it("rejects a write task whose starter equals the solution", () => {
    const item = f.codeItem();
    codeOf(item).starter = codeOf(item).solution;
    expect(check(item)[0]).toContain("starter is identical to the solution");
  });

  it("enforces example and test counts and distinctness", () => {
    const item = f.codeItem();
    codeOf(item).examples = [];
    codeOf(item).tests = codeOf(item).tests.slice(0, 2);
    const errors = check(item).join("\n");
    expect(errors).toContain("needs 1 to 3 examples but has 0");
    expect(errors).toContain("needs 3 to 8 hidden tests but has 2");
  });

  it("flags a hidden test that repeats an example or another test", () => {
    const item = f.codeItem();
    const example = codeOf(item).examples[0]!;
    codeOf(item).tests[0] = {
      name: "copy of example",
      args: [],
      calls: example.calls,
      expected: example.expected,
    };
    codeOf(item).tests[2] = { ...codeOf(item).tests[1]!, name: "same as test 2" };
    const errors = check(item);
    expect(errors).toContain(
      "quiz item 'k1' hidden test 1 repeats example 1; every example and test must differ",
    );
    expect(errors).toContain(
      "quiz item 'k1' hidden test 3 repeats hidden test 2; every example and test must differ",
    );
  });

  it("treats object key order as irrelevant when comparing cases", () => {
    const item = f.codeItem();
    codeOf(item).examples[0] = { name: "e", args: [{ a: 1, b: 2 }], expected: 1 };
    codeOf(item).tests[0] = { name: "t", args: [{ b: 2, a: 1 }], expected: 1 };
    expect(check(item).join("\n")).toContain("hidden test 1 repeats example 1");
  });

  it("flags duplicate test names", () => {
    const item = f.codeItem();
    codeOf(item).tests[1] = { ...codeOf(item).tests[1]!, name: "Independent Counters" };
    expect(check(item)).toContain("quiz item 'k1' hidden tests need distinct names");
  });

  it("flags non-JSON values and oversized cases", () => {
    const item = f.codeItem();
    codeOf(item).tests[0] = { name: "nan", args: [Number.NaN], expected: 1 };
    codeOf(item).tests[1] = { name: "big", args: ["x".repeat(CODE_LIMITS.caseBytes)], expected: 1 };
    const errors = check(item).join("\n");
    expect(errors).toContain("hidden test 1 has values that are not plain JSON");
    expect(errors).toMatch(/hidden test 2 is \d+ bytes of JSON; the limit is 4096/);
  });

  it("flags code over 20 KB", () => {
    const item = f.codeItem();
    codeOf(item).solution += `\n// ${"x".repeat(CODE_LIMITS.codeBytes)}`;
    expect(
      check(item).some((e) => e.includes("solution is") && e.includes("the limit is 20480")),
    ).toBe(true);
  });

  it("requires the answer to explain, not repeat the code", () => {
    const same = f.codeItem();
    same.answer = codeOf(same).solution;
    expect(check(same)).toEqual([
      "quiz item 'k1' answer repeats the solution code; it must explain why the solution works",
    ]);

    const fenced = f.codeItem();
    fenced.answer = "```js\n" + codeOf(fenced).solution + "\n```";
    expect(check(fenced)[0]).toContain("answer repeats the solution code");

    const block = f.codeItem();
    block.answer = "```js\nlet x = 1;\n```";
    expect(check(block)[0]).toContain("answer is only a code block");
  });
});

describe("checkAssessmentCoverage with code challenges", () => {
  const slugs = ["closures", "memory-leaks"];
  const code = { topicLanguage: "javascript" } as const;

  it("accepts the base quiz on a non-code topic and an assessment with code challenges on a code topic", () => {
    expect(checkAssessmentCoverage(f.assessmentQuiz(), slugs)).toEqual([]);
    expect(checkAssessmentCoverage(f.codeAssessmentQuiz(), slugs, code)).toEqual([]);
  });

  it("counts code challenges as written", () => {
    const quiz = f.codeAssessmentQuiz();
    // 7 items: 2 code, 1 short_answer, 2 explain_why... turn 2 written items into predict
    quiz.items[1]!.kind = "predict";
    quiz.items[3]!.kind = "predict";
    // written = a1(code) a3(code) a5(short) = 3 of 7 -> below 70%
    expect(checkAssessmentCoverage(quiz, slugs, code)[0]).toBe(
      "only 3 of 7 items are short_answer, explain_why or code_challenge; at least 70% must be written",
    );
  });

  it("requires at least one code challenge on a code topic", () => {
    const errors = checkAssessmentCoverage(f.assessmentQuiz(), slugs, code);
    expect(errors).toEqual([
      "this is a javascript topic, so include at least 1 code_challenge item; there are none",
    ]);
  });

  it("caps code challenges at 40% of items", () => {
    const quiz = f.codeAssessmentQuiz();
    quiz.items[4] = { ...f.codeItem("javascript", "a5"), concepts: ["closures", "memory-leaks"] };
    // 3 of 7 = 43% > 40%
    expect(checkAssessmentCoverage(quiz, slugs, code)).toEqual([
      "3 of 7 items are code_challenge; at most 40% may be",
    ]);
  });

  it("accepts exactly 40% code challenges", () => {
    const quiz = f.assessmentQuiz();
    const template = quiz.items[0]!;
    quiz.items = Array.from({ length: 5 }, (_, i) => ({
      ...template,
      id: `y${i}`,
      kind: i < 2 ? ("code_challenge" as const) : ("short_answer" as const),
      concepts: [i % 2 === 0 ? "closures" : "memory-leaks"],
    }));
    expect(checkAssessmentCoverage(quiz, slugs, code)).toEqual([]);
  });

  it("forbids code challenges on a non-code topic", () => {
    expect(checkAssessmentCoverage(f.codeAssessmentQuiz(), slugs, { topicLanguage: null })).toEqual(
      ["2 items are code_challenge but this topic has no code language; use other kinds"],
    );
    expect(checkAssessmentCoverage(f.codeAssessmentQuiz(), slugs)).toHaveLength(1);
  });

  it("exports the updated mix constants", () => {
    expect(ASSESSMENT_MIX.codeChallenge).toEqual({ minItems: 1, maxShare: 0.4 });
  });
});
