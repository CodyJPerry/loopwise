// Generation-time verification of code challenges through a real sandbox RunnerPool (JavaScript
// and Python): passing references, failing references with readable retry errors, starters that
// already pass or do not load, and sandbox faults that fail the stage instead of the retry.
import type { CodeChallenge, Quiz, QuizItem } from "contracts";
import { RunnerPool } from "runner";
import { afterAll, describe, expect, it } from "vitest";
import { ServiceError } from "@/server/errors";
import { verifyCodeChallenges, type CodeRunner } from "@/server/generation/verify-code";

const pool = new RunnerPool();
afterAll(() => pool.shutdown());

export const JS_COUNTER: CodeChallenge = {
  language: "javascript",
  task: "write",
  mode: "function",
  entry: "makeCounter",
  starter: "function makeCounter(start) {\n  return null;\n}",
  solution: "function makeCounter(start) {\n  let count = start;\n  return () => ++count;\n}",
  examples: [{ name: "counts up from 0", args: [0], calls: [[], [], []], expected: [1, 2, 3] }],
  tests: [
    { name: "starts from 10", args: [10], calls: [[], []], expected: [11, 12] },
    { name: "negative start", args: [-2], calls: [[], [], []], expected: [-1, 0, 1] },
    { name: "single call", args: [5], calls: [[]], expected: [6] },
  ],
};

const PY_COUNTER: CodeChallenge = {
  language: "python",
  task: "write",
  mode: "function",
  entry: "make_counter",
  starter: "def make_counter(start):\n    pass\n",
  solution:
    "def make_counter(start):\n    count = start\n    def step():\n        nonlocal count\n        count += 1\n        return count\n    return step\n",
  examples: [{ name: "counts up", args: [0], calls: [[], []], expected: [1, 2] }],
  tests: [
    { name: "from ten", args: [10], calls: [[]], expected: [11] },
    { name: "negative", args: [-1], calls: [[], []], expected: [0, 1] },
    { name: "three calls", args: [1], calls: [[], [], []], expected: [2, 3, 4] },
  ],
};

const challengeItem = (id: string, code: CodeChallenge): QuizItem => ({
  id,
  kind: "code_challenge",
  prompt: "Write the counter.",
  concepts: ["closure"],
  anchors: [{ chunk_id: "c1", label: "#closure" }],
  answer: "The inner function keeps a reference to the outer variable.",
  rubric: { full: "f", partial: "p", wrong: "w" },
  code,
});

const quizOf = (...items: QuizItem[]): Quiz => ({ module: 1, items });

/** Verifies with the topic language taken from the quiz's first challenge. */
const verify = (quiz: Quiz, runner: CodeRunner = pool) =>
  verifyCodeChallenges(quiz, runner, {
    topicLanguage: quiz.items.find((i) => i.code)?.code?.language ?? null,
  });

describe("verifyCodeChallenges", () => {
  it("accepts JavaScript and Python challenges whose references pass and starters fail", async () => {
    const errors = [
      ...(await verify(quizOf(challengeItem("q1", JS_COUNTER)))),
      ...(await verify(quizOf(challengeItem("q2", PY_COUNTER)))),
    ];
    expect(errors).toEqual([]);
  }, 30_000);

  it("reports a reference solution that fails, naming the case with expected and got", async () => {
    const broken = {
      ...JS_COUNTER,
      solution: "function makeCounter(start) {\n  return () => start + 1;\n}",
    };
    const errors = await verify(quizOf(challengeItem("q3", broken)));
    expect(errors).toContain(
      "item q3: the reference solution fails example 1 ('counts up from 0'): expected [1,2,3] got [1,1,1]",
    );
    expect(errors).toContain(
      "item q3: the reference solution fails hidden test 2 ('negative start'): expected [-1,0,1] got [-1,-1,-1]",
    );
  });

  it("reports a reference solution that does not run or throws", async () => {
    const syntax = { ...JS_COUNTER, solution: "function makeCounter(start) { return () => ++;" };
    expect((await verify(quizOf(challengeItem("q4", syntax))))[0]).toMatch(
      /^item q4: the reference solution does not run/,
    );
    const throws = {
      ...PY_COUNTER,
      solution: "def make_counter(start):\n    raise ValueError('nope')\n",
    };
    const errors = await verify(quizOf(challengeItem("q5", throws)));
    expect(errors[0]).toMatch(
      /^item q5: the reference solution fails example 1 \('counts up'\): .*nope/,
    );
  }, 30_000);

  it("rejects a starter that already passes, or that does not load", async () => {
    const solved = {
      ...JS_COUNTER,
      starter: JS_COUNTER.solution.replace("count", "n").replaceAll("count", "n"),
    };
    expect(await verify(quizOf(challengeItem("q6", solved)))).toEqual([
      expect.stringMatching(/^item q6: the starter already passes every hidden test/),
    ]);
    const emptyBody = { ...PY_COUNTER, starter: "def make_counter(start):\n    # your code\n" };
    expect(await verify(quizOf(challengeItem("q7", emptyBody)))).toEqual([
      expect.stringMatching(/^item q7: the starter code does not load .*`pass` in Python/),
    ]);
  }, 30_000);

  it("verifies stdout challenges against the complete output", async () => {
    const stdout: CodeChallenge = {
      language: "javascript",
      task: "fix",
      mode: "stdout",
      entry: "",
      starter: "for (var i = 0; i < 2; i++) {}\nconsole.log(i - 1);",
      solution: "for (let i = 0; i < 2; i++) console.log(i);",
      examples: [{ name: "prints both", args: [], expected: ["0", "1"] }],
      tests: [{ name: "both lines", args: [], expected: ["0", "1"] }],
    };
    expect(await verify(quizOf(challengeItem("q8", stdout)))).toEqual([]);
    // The runner compares stdout examples for equality, so an example listing only the first
    // lines fails even for a correct program (the prompt asks for the complete output).
    const prefix = { ...stdout, examples: [{ name: "first line", args: [], expected: ["0"] }] };
    expect(await verify(quizOf(challengeItem("q8", prefix)))).toEqual([
      expect.stringMatching(/fails example 1 \('first line'\): expected \["0"\] got \["0","1"\]/),
    ]);
  });

  it("requires the starter to fail a hidden test, not just an example", async () => {
    // Special-cases the example (start 0) but is otherwise a correct counter.
    const gamed: CodeChallenge = {
      ...JS_COUNTER,
      starter:
        "function makeCounter(start) {\n  let count = start;\n  return () => (start === 0 ? 99 : ++count);\n}",
    };
    // Fails example 1 (start 0) but passes every hidden test (none start at 0).
    expect(await verify(quizOf(challengeItem("q11", gamed)))).toEqual([
      expect.stringMatching(/^item q11: the starter already passes every hidden test/),
    ]);
  });

  it("does not send a challenge that fails the static checks to the sandbox", async () => {
    const calls: unknown[] = [];
    const recording: CodeRunner = {
      run: async (input) => {
        calls.push(input);
        return pool.run(input);
      },
    };
    const huge = "x".repeat(5000);
    const oversized: CodeChallenge = {
      ...JS_COUNTER,
      tests: [
        ...JS_COUNTER.tests.slice(0, 2),
        { name: "huge", args: [huge], calls: [[]], expected: [1] },
      ],
    };
    expect(await verify(quizOf(challengeItem("q12", oversized)), recording)).toEqual([]);
    expect(calls).toHaveLength(0);
    // The wrong language is a static error too: not run.
    expect(
      await verifyCodeChallenges(quizOf(challengeItem("q13", JS_COUNTER)), recording, {
        topicLanguage: "python",
      }),
    ).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("ignores non-challenge items and fails the stage when the sandbox itself fails", async () => {
    const written: QuizItem = { ...challengeItem("q9", JS_COUNTER), kind: "short_answer" };
    delete (written as { code?: unknown }).code;
    const failing = { run: async () => Promise.reject(new Error("The runner is busy")) };
    expect(await verify(quizOf(written), failing)).toEqual([]);
    await expect(verify(quizOf(challengeItem("q10", JS_COUNTER)), failing)).rejects.toBeInstanceOf(
      ServiceError,
    );
  });
});
