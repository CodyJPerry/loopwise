// predict_output end to end: the pure score, sandbox verification (real RunnerPool, JavaScript and
// Python), the learner view, generation through a real stage with a fake LlmClient (mismatch then
// retry), deterministic grading with no model call, and the written-evidence rule.
// The Postgres parts are skipped (with a reason) when Postgres is unreachable.
import type { PredictOutput, Quiz, QuizItem } from "contracts";
import { and, asc, eq } from "drizzle-orm";
import { RunnerPool, type RunInput, type RunResult } from "runner";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool as pgPool } from "@/server/db/client";
import {
  activities,
  concepts,
  generations,
  learningTopics,
  practiceSets,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { questionText } from "@/server/generation/module-checks";
import { runPracticeSet } from "@/server/generation/module-stages";
import type { CodeRunner } from "@/server/generation/verify-code";
import {
  END_MARKER,
  predictErrors,
  predictRunInput,
  verifyPredictOutputs,
} from "@/server/generation/verify-predict";
import { countWrittenAttemptsSince, getConceptEvidence } from "@/server/progress/evidence";
import { PREDICT_PARTIAL_MAX, scorePredictOutput } from "@/server/progress/predict-score";
import { gradeAndStoreAttempt } from "@/server/services/attempts";
import { getPracticeSet } from "@/server/services/practice-sets";
import { toLearnerView } from "@/server/services/quizzes";
import { FakeLlmClient } from "./helpers/fake-llm";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pgPool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[predict-output.test] Postgres is not reachable; skipping the database parts.");
}

const runner = new RunnerPool();

afterAll(async () => {
  await runner.shutdown();
});

// The two worked examples from prompts/predict-output/v1.md: they must verify as written.
const JS_LOOP: PredictOutput = {
  language: "javascript",
  program:
    'const withVar = [];\nfor (var i = 0; i < 3; i++) withVar.push(() => i);\nconst withLet = [];\nfor (let j = 0; j < 3; j++) withLet.push(() => j);\nconsole.log(withVar.map((f) => f()).join(" "));\nconsole.log(withLet.map((f) => f()).join(" "));',
  expected_output: ["3 3 3", "0 1 2"],
};
const PY_DEFAULT: PredictOutput = {
  language: "python",
  program:
    'def add_item(item, bucket=[]):\n    bucket.append(item)\n    return bucket\n\nprint(add_item("a"))\nprint(add_item("b"))\nprint(add_item("c", []))',
  expected_output: ["['a']", "['a', 'b']", "['c']"],
};

const rubric = { full: "Names the idea.", partial: "Half of it.", wrong: "The misconception." };
const anchors = [{ chunk_id: "c2", label: "#closure" }];

const predictItem = (id: string, predict: PredictOutput, prompt?: string): QuizItem => ({
  id,
  kind: "predict_output",
  prompt: prompt ?? "What does this program print?",
  concepts: ["closure"],
  anchors,
  answer:
    "The var loop shares one binding that ends at 3; let makes a fresh binding per iteration.",
  rubric,
  difficulty: 3,
  predict,
});

const quizOf = (...items: QuizItem[]): Quiz => ({ module: 1, items });

const verify = (
  quiz: Quiz,
  run: CodeRunner = runner,
  topicLanguage = quiz.items[0]?.predict?.language ?? null,
) => verifyPredictOutputs(quiz, run, { topicLanguage });

// ─── Score ───────────────────────────────────────────────────────────────────

describe("scorePredictOutput", () => {
  const expected = ["3 3 3", "0 1 2", "done"];

  it("scores an exact answer 1.0 after normalising CRLF, trailing spaces and trailing blank lines", () => {
    const result = scorePredictOutput(expected, "3 3 3  \r\n0 1 2\r\ndone\n\n\n");
    expect(result).toMatchObject({ score: 1, matched: 3, total: 3, exact: true });
    expect(result.lines.every((l) => l.match)).toBe(true);
  });

  it("caps a partial answer at 0.5 times the share of lines matched in place", () => {
    const result = scorePredictOutput(expected, "3 3 3\n3 3 3\ndone");
    expect(result.score).toBeCloseTo((PREDICT_PARTIAL_MAX * 2) / 3);
    expect(result.lines[1]).toEqual({ expected: "0 1 2", got: "3 3 3", match: false });
    expect(result.exact).toBe(false);
  });

  it("never passes 0.7 without an exact match, even with every line right plus an extra one", () => {
    const result = scorePredictOutput(expected, "3 3 3\n0 1 2\ndone\nextra");
    expect(result.score).toBe(PREDICT_PARTIAL_MAX);
    expect(result.lines[3]).toEqual({ expected: null, got: "extra", match: false });
  });

  it("keeps leading whitespace, case and quotes significant", () => {
    expect(scorePredictOutput(["  indented"], "indented").score).toBe(0);
    expect(scorePredictOutput(["Done"], "done").score).toBe(0);
    expect(scorePredictOutput(["['a']"], '["a"]').score).toBe(0);
    expect(scorePredictOutput(["  indented"], "  indented").score).toBe(1);
  });

  it("gives a missing line no credit", () => {
    const result = scorePredictOutput(expected, "3 3 3");
    expect(result.score).toBeCloseTo(PREDICT_PARTIAL_MAX / 3);
    expect(result.lines[2]).toEqual({ expected: "done", got: null, match: false });
  });
});

// ─── Verification ────────────────────────────────────────────────────────────

describe("verifyPredictOutputs", () => {
  it("accepts the prompt's JavaScript and Python examples", async () => {
    expect(await verify(quizOf(predictItem("q1", JS_LOOP)))).toEqual([]);
    expect(await verify(quizOf(predictItem("q2", PY_DEFAULT)))).toEqual([]);
  }, 30_000);

  it("turns a wrong expected output into a specific retry message", async () => {
    const wrong = { ...JS_LOOP, expected_output: ["0 1 2", "0 1 2"] };
    expect(await verify(quizOf(predictItem("p3", wrong)))).toEqual([
      'Item p3 says the output is ["0 1 2","0 1 2"], but the program prints ["3 3 3","0 1 2"]. Fix the program, the expected output and the explanation together.',
    ]);
  });

  it("fails a program that raises an uncaught error and explains how to print the error", async () => {
    const throwing: PredictOutput = {
      language: "python",
      program: 'print("before")\nraise ValueError("boom")',
      expected_output: ["before", "ValueError"],
    };
    const [error] = await verify(quizOf(predictItem("q4", throwing)));
    expect(error).toMatch(/^Item q4: the program raised an uncaught error \(ValueError: boom/);
    expect(error).toContain("type(e).__name__");
  }, 30_000);

  it("reports output that differs between the two runs as nondeterminism", async () => {
    let call = 0;
    const flaky: CodeRunner = {
      run: async (input: RunInput): Promise<RunResult> => ({
        status: "ok",
        results: [{ index: 0, visible: true, pass: true }],
        stdout: call++ === 0 ? `1\n${END_MARKER}\n` : `2\n${END_MARKER}\n`,
        durationMs: 1,
        ...(input.mode === "stdout" ? {} : { error: "unexpected mode" }),
      }),
    };
    const item = predictItem("q5", { ...JS_LOOP, expected_output: ["1"] });
    expect(await verify(quizOf(item), flaky)).toEqual([
      'Item q5: the program printed different output on two runs (["1"] then ["2"]); write a deterministic program',
    ]);
    expect(call).toBe(2);
  });

  it("does not send items that fail the static checks to the sandbox", async () => {
    const calls: RunInput[] = [];
    const recording: CodeRunner = {
      run: async (input) => {
        calls.push(input);
        return runner.run(input);
      },
    };
    const random: PredictOutput = { ...JS_LOOP, program: "console.log(Math.random() > 2);" };
    expect(await verify(quizOf(predictItem("q6", random)), recording)).toEqual([]);
    // Wrong language for the topic: also static, also not run.
    expect(await verify(quizOf(predictItem("q7", JS_LOOP)), recording, "python")).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("fails the stage with a ServiceError when the sandbox itself fails", async () => {
    const broken: CodeRunner = {
      run: async () => {
        throw new Error("pool is shut down");
      },
    };
    const attempt = verify(quizOf(predictItem("q8", JS_LOOP)), broken);
    await expect(attempt).rejects.toBeInstanceOf(ServiceError);
    await expect(attempt).rejects.toThrow(
      /could not check the generated predict-the-output programs/,
    );
  });

  it("builds a stdout request with the end marker after the program", () => {
    expect(predictRunInput(JS_LOOP)).toEqual({
      language: "javascript",
      mode: "stdout",
      code: `${JS_LOOP.program}\n;console.log("${END_MARKER}");`,
      cases: [
        {
          index: 0,
          visible: true,
          name: "output",
          args: [],
          expected: ["3 3 3", "0 1 2", END_MARKER],
        },
      ],
    });
    expect(predictRunInput(PY_DEFAULT).code.endsWith(`\nprint("${END_MARKER}")`)).toBe(true);
  });

  it("fails a JavaScript program that exits early with an error", async () => {
    const throwing: PredictOutput = {
      language: "javascript",
      program: 'console.log("before");\nnull.x;',
      expected_output: ["before"],
    };
    const [error] = await verify(quizOf(predictItem("q10", throwing)));
    expect(error).toMatch(/^Item q10: the program raised an uncaught error \(TypeError/);
  });

  it("fails a run that ends ok but never reaches the end marker (defence in depth)", () => {
    const cutShort: RunResult = {
      status: "ok",
      results: [{ index: 0, visible: true, pass: false }],
      stdout: "before\n",
      durationMs: 3,
    };
    expect(predictErrors("Item q11", JS_LOOP, [cutShort])[0]).toMatch(
      /^Item q11: the program stopped before reaching its last line/,
    );
  });

  it("reports a stopped run with its status", () => {
    const stopped: RunResult = {
      status: "timeout",
      results: [{ index: 0, visible: true, pass: false, error: "Time limit exceeded" }],
      stdout: "",
      durationMs: 5000,
    };
    expect(predictErrors("Item q9", JS_LOOP, [stopped])[0]).toMatch(
      /^Item q9: the program was stopped \(timeout\): Time limit exceeded/,
    );
  });
});

// ─── Learner view and seen identity ──────────────────────────────────────────

describe("predict_output learner view", () => {
  it("exposes only the language, the program and the line count", () => {
    const view = toLearnerView(predictItem("q1", PY_DEFAULT));
    expect(view.predict).toEqual({
      language: "python",
      program: PY_DEFAULT.program,
      lineCount: 3,
    });
    const json = JSON.stringify(view);
    expect(json).not.toContain("expected_output");
    expect(json).not.toContain("['a', 'b']");
    expect(json).not.toContain("answer");
    expect(json).not.toContain("rubric");
  });

  it("treats two items with the same prompt and different programs as different questions", () => {
    const a = questionText(predictItem("q1", JS_LOOP));
    const b = questionText(predictItem("q2", PY_DEFAULT));
    expect(a).not.toBe(b);
    expect(a).toContain("withVar");
  });
});

// ─── Generation, grading and evidence (Postgres) ─────────────────────────────

describe.skipIf(!dbUp)("predict_output through the stages (real Postgres)", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let closureId: string;

  const written = (id: string, prompt: string, kind = "explain_why"): QuizItem =>
    ({
      id,
      kind,
      prompt,
      concepts: ["closure"],
      anchors,
      answer: "A full answer.",
      rubric,
    }) as QuizItem;

  const CHALLENGE: QuizItem = {
    id: "p3",
    kind: "code_challenge",
    prompt:
      "Write `makeAdder(n)` that returns a function adding `n` to its argument.\n\n```javascript\nfunction makeAdder(n) { ... }\n```",
    concepts: ["closure"],
    anchors,
    answer: "The returned function keeps a reference to `n` from makeAdder's scope.",
    rubric,
    difficulty: 2,
    code: {
      language: "javascript",
      task: "write",
      mode: "function",
      entry: "makeAdder",
      starter: "function makeAdder(n) {\n  return null;\n}",
      solution: "function makeAdder(n) {\n  return (x) => x + n;\n}",
      examples: [{ name: "adds two", args: [2], calls: [[3]], expected: [5] }],
      tests: [
        { name: "adds ten", args: [10], calls: [[1], [2]], expected: [11, 12] },
        { name: "adds zero", args: [0], calls: [[7]], expected: [7] },
        { name: "negative", args: [-1], calls: [[1]], expected: [0] },
      ],
    },
  };

  const practiceSet = (predict: PredictOutput) => ({
    quiz: {
      module: 1,
      items: [
        written(
          "p1",
          "Explain to a friend why an inner function can still use a variable from the function that created it.",
        ),
        written(
          "p2",
          "Describe what a function value carries with it when it is returned from another function.",
          "short_answer",
        ),
        CHALLENGE,
        predictItem("p4", predict),
      ],
    },
  });

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Predict output fixture");
    await db
      .update(learningTopics)
      .set({ codeLanguage: "javascript" })
      .where(eq(learningTopics.id, seed.topicId));
    const [row] = await db
      .select({ id: concepts.id })
      .from(concepts)
      .where(and(eq(concepts.topicId, seed.topicId), eq(concepts.slug, "closure")));
    closureId = row!.id;
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pgPool.end();
  });

  const newSet = async () => {
    const [set] = await db
      .insert(practiceSets)
      .values({ moduleId: seed.module1, reason: "targeted", conceptIds: [closureId] })
      .returning();
    return set!.id;
  };

  let storedActivityId: string;

  it("retries a wrong expected output, then stores the verified item without leaking it", async () => {
    const setId = await newSet();
    const wrong = { ...JS_LOOP, expected_output: ["0 1 2", "0 1 2"] };
    const client = new FakeLlmClient([practiceSet(wrong), practiceSet(JS_LOOP)]);
    const result = await runPracticeSet(setId, { db, client, model: "fake-model", runner });
    expect(result).toMatchObject({ itemCount: 4 });

    const first = client.requests[0]!.prompt;
    expect(first).toContain("A `predict_output` item shows the learner a short JavaScript program");
    expect(first).toContain("Include up to 1 `predict_output` item in this set");
    expect(client.requests[1]!.prompt).toContain(
      'Item p4 says the output is ["0 1 2","0 1 2"], but the program prints ["3 3 3","0 1 2"].',
    );

    const logged = await db
      .select()
      .from(generations)
      .where(and(eq(generations.topicId, seed.topicId), eq(generations.stage, "practice-set")))
      .orderBy(asc(generations.createdAt));
    expect(logged.slice(-2).map((r) => r.validationOk)).toEqual([false, true]);
    expect(logged.at(-1)!.promptVersion).toBe(
      "system/v2+practice-targeted/v4+code-challenges/v1+predict-output/v1",
    );

    const [stored] = await db
      .select()
      .from(activities)
      .where(and(eq(activities.practiceSetId, setId), eq(activities.position, 4)));
    expect((stored!.payload as unknown as QuizItem).predict?.expected_output).toEqual(
      JS_LOOP.expected_output,
    );
    storedActivityId = stored!.id;

    const view = await getPracticeSet(setId, db);
    const item = view.items.find((i) => i.kind === "predict_output")!;
    expect(item.predict).toEqual({
      language: "javascript",
      program: JS_LOOP.program,
      lineCount: 2,
    });
    const json = JSON.stringify(view);
    expect(json).not.toContain("expected_output");
    expect(json).not.toContain("3 3 3");
  }, 30_000);

  it("rejects predict_output on a topic without a code language and says so in the prompt", async () => {
    await db
      .update(learningTopics)
      .set({ codeLanguage: null })
      .where(eq(learningTopics.id, seed.topicId));
    try {
      const setId = await newSet();
      const fresh = (n: number) => {
        const set = practiceSet(JS_LOOP);
        set.quiz.items = [
          written(
            "p1",
            `Fresh angle ${n}: teach what a closure keeps alive after its parent returns, with a timer example.`,
          ),
          written(
            "p2",
            `Fresh angle ${n}: why do two closures from one factory call share state?`,
            "short_answer",
          ),
          written(
            "p3",
            `Fresh angle ${n}: predict what happens when a callback reads a loop variable later.`,
            "predict",
          ),
          predictItem("p4", JS_LOOP, `Fresh angle ${n}: what does this print?`),
        ];
        return set;
      };
      const client = new FakeLlmClient([fresh(1), fresh(2)]);
      await expect(
        runPracticeSet(setId, { db, client, model: "fake-model", runner }),
      ).rejects.toThrow(/predict_output but this topic has no code language/);
      expect(client.requests[0]!.prompt).toContain("do not write `predict_output` items");
    } finally {
      await db
        .update(learningTopics)
        .set({ codeLanguage: "javascript" })
        .where(eq(learningTopics.id, seed.topicId));
    }
  });

  it("grades by exact comparison with no model call, and partial answers stay below 0.7", async () => {
    const noModel = new FakeLlmClient([]);
    const deps = { db, client: noModel, model: "fake-model" };

    const partial = await gradeAndStoreAttempt(storedActivityId, { output: "0 1 2\n0 1 2" }, deps);
    expect(partial.score).toBeCloseTo(0.25);
    expect(partial.gradedBy).toBe("rule");
    expect(partial.predict?.lines).toEqual([
      { expected: "3 3 3", got: "0 1 2", match: false },
      { expected: "0 1 2", got: "0 1 2", match: true },
    ]);
    expect(partial.reread).toBeDefined();
    expect(partial.reveal.expectedOutput).toEqual(["3 3 3", "0 1 2"]);

    const exact = await gradeAndStoreAttempt(
      storedActivityId,
      { output: "3 3 3  \r\n0 1 2\n\n" },
      deps,
    );
    expect(exact.score).toBe(1);
    expect(exact.conceptsShown).toEqual(["closure"]);
    expect(noModel.requests).toHaveLength(0);

    await expect(gradeAndStoreAttempt(storedActivityId, { output: " \n\n" }, deps)).rejects.toThrow(
      /Type the output/,
    );
    await expect(gradeAndStoreAttempt(storedActivityId, { text: "3 3 3" }, deps)).rejects.toThrow(
      /Type what the program prints/,
    );
  });

  it("does not count predict_output answers as written evidence", async () => {
    // The only attempts on this fixture are the predict_output answers in this file (the grading
    // test stored two), so the closure concept has answers on a day but no written evidence.
    const since = new Date(0);
    await gradeAndStoreAttempt(
      storedActivityId,
      { output: "3 3 3\n0 1 2" },
      { db, client: new FakeLlmClient([]), model: "m" },
    );
    const evidence = (await getConceptEvidence(db, [closureId], "UTC")).get(closureId)!;
    expect(evidence.writtenAttempts).toBe(0);
    expect(evidence.distinctDays).toBe(1);
    expect((await countWrittenAttemptsSince(db, [closureId], since)).get(closureId)).toBe(0);
  });
});
