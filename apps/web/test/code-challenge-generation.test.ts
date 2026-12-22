// Code challenges through the real generation stages: Postgres, a fake LlmClient and a real
// sandbox RunnerPool. A broken reference solution triggers the retry, a still-broken one fails the
// stage with a readable error, non-code topics get no challenges, code topics must include them,
// and the learner view never carries the solution, hidden tests or their names.
// Skipped (with a reason) when Postgres is unreachable.
import type { CodeChallenge, QuizItem } from "contracts";
import { and, asc, eq } from "drizzle-orm";
import { RunnerPool } from "runner";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool as pgPool } from "@/server/db/client";
import {
  activities,
  concepts,
  generations,
  learningTopics,
  practiceSets,
} from "@/server/db/schema";
import { runPracticeSet } from "@/server/generation/module-stages";
import { runQuiz } from "@/server/generation/stages";
import { processPracticeSetJob } from "@/server/services/generation";
import { getPracticeSet } from "@/server/services/practice-sets";
import { FakeLlmClient } from "./helpers/fake-llm";
import { reply, seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pgPool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[code-challenge-generation.test] Postgres is not reachable; skipping.");
}

const runner = new RunnerPool();

const rubric = {
  full: "Names the core idea.",
  partial: "Half of it.",
  wrong: "The misconception.",
};
const anchors = [{ chunk_id: "c2", label: "#closure" }];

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

const COUNTER: CodeChallenge = {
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

const challenge = (code: CodeChallenge): QuizItem => ({
  id: "p3",
  kind: "code_challenge",
  prompt:
    "Write `makeCounter(start)` that returns a function; each call returns the next number after `start`.\n\n```javascript\nfunction makeCounter(start) { ... }\n```",
  concepts: ["closure"],
  anchors,
  answer:
    "The returned function keeps a reference to `count` in makeCounter's scope, so each call updates the same variable and the value persists.",
  rubric,
  difficulty: 2,
  code,
});

const BROKEN = {
  ...COUNTER,
  solution: "function makeCounter(start) {\n  return () => start + 1;\n}",
};

const FIRST_PROMPTS = [
  "Explain, in your own words, why a function returned from another function can still read that function's local variables.",
  "Two counters are created from the same factory. Predict whether incrementing one changes the other, and explain why.",
];
const OTHER_PROMPTS = [
  "Teach a classmate what a closure captures, using a made-up greeting function as your example.",
  "A loop schedules three callbacks that log a shared variable. Predict the output and say what each callback holds on to.",
];

/** A code topic's set also needs a predict_output item; two genuinely different programs. */
const PROGRAMS = [
  {
    program:
      "const make = () => { let c = 0; return () => ++c; };\nconst a = make();\nconst b = make();\na();\nconsole.log(a(), b());",
    expected_output: ["2 1"],
  },
  {
    program:
      'function greeter(name) {\n  return function (greeting) {\n    return greeting + ", " + name;\n  };\n}\nconst hi = greeter("Ada");\nconsole.log(hi("Hello"));\nconsole.log(greeter("Lin")("Bye"));',
    expected_output: ["Hello, Ada", "Bye, Lin"],
  },
];

const predictOutput = (n: number): QuizItem => ({
  id: "p4",
  kind: "predict_output",
  prompt: "What does this program print?",
  concepts: ["closure"],
  anchors,
  answer: "Each returned function closes over its own variables from the call that created it.",
  rubric,
  difficulty: 2,
  predict: { language: "javascript", ...PROGRAMS[n]! },
});

const practiceSet = (code: CodeChallenge, prompts = FIRST_PROMPTS, n = 0) => ({
  quiz: {
    module: 1,
    items: [
      written("p1", prompts[0]!),
      written("p2", prompts[1]!, "predict"),
      challenge(code),
      predictOutput(n),
    ],
  },
});

describe.skipIf(!dbUp)("code challenge generation", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let closureId: string;
  const deps = (replies: unknown[]) => ({
    db,
    client: new FakeLlmClient(replies),
    model: "fake-model",
    runner,
  });
  const newTargetedSet = async () => {
    const [set] = await db
      .insert(practiceSets)
      .values({ moduleId: seed.module1, reason: "targeted", conceptIds: [closureId] })
      .returning();
    return set!.id;
  };

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Code challenge fixture");
    const [row] = await db
      .select({ id: concepts.id })
      .from(concepts)
      .where(and(eq(concepts.topicId, seed.topicId), eq(concepts.slug, "closure")));
    closureId = row!.id;
  });

  afterAll(async () => {
    await runner.shutdown();
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pgPool.end();
  });

  const setLanguage = (language: "javascript" | null) =>
    db
      .update(learningTopics)
      .set({ codeLanguage: language })
      .where(eq(learningTopics.id, seed.topicId));

  it("rejects code challenges on a topic without a code language and says so in the prompt", async () => {
    await setLanguage(null);
    const setId = await newTargetedSet();
    const d = deps([practiceSet(COUNTER), practiceSet(COUNTER)]);
    await expect(runPracticeSet(setId, d)).rejects.toThrow(/no code language/);
    expect(d.client.requests[0]!.prompt).toContain("This topic has no code language");
    expect(d.client.requests[0]!.prompt).not.toContain("## The `code` object");
  });

  it("retries a challenge whose reference solution fails its tests, then stores it verified", async () => {
    await setLanguage("javascript");
    const setId = await newTargetedSet();
    const d = deps([practiceSet(BROKEN), practiceSet(COUNTER)]);
    const result = await runPracticeSet(setId, d);
    expect(result).toMatchObject({ itemCount: 4 });

    // The prompt carries the JavaScript challenge rules; the retry names the failing cases.
    expect(d.client.requests[0]!.prompt).toContain("This topic's code language is JavaScript");
    expect(d.client.requests[0]!.prompt).toContain("Include up to 1 `code_challenge` item");
    expect(d.client.requests[0]!.prompt).toContain("Include up to 1 `predict_output` item");
    // Per-concept mix: no absolute count that a 3-item set could not meet.
    expect(d.client.requests[0]!.prompt).not.toContain("At least 3 are");
    expect(d.client.requests[0]!.prompt).toContain("exactly one `explain_why`");
    const retry = d.client.requests[1]!.prompt;
    expect(retry).toContain(
      "item p3: the reference solution fails hidden test 1 ('starts from 10'): expected [11,12] got [11,11]",
    );

    const logged = await db
      .select()
      .from(generations)
      .where(and(eq(generations.topicId, seed.topicId), eq(generations.stage, "practice-set")))
      .orderBy(asc(generations.createdAt));
    const last = logged.slice(-2);
    expect(last.map((r) => r.validationOk)).toEqual([false, true]);
    expect(last[0]!.validationErrors).toEqual(
      expect.arrayContaining([expect.stringMatching(/reference solution fails example 1/)]),
    );
    expect(last[1]!.promptVersion).toBe(
      "system/v3+practice-targeted/v4+code-challenges/v1+predict-output/v1",
    );

    // Stored with its code object; the learner view drops the solution, tests and test names.
    const [stored] = await db
      .select()
      .from(activities)
      .where(and(eq(activities.practiceSetId, setId), eq(activities.position, 3)));
    expect((stored!.payload as unknown as QuizItem).code?.solution).toBe(COUNTER.solution);

    const view = await getPracticeSet(setId, db);
    const item = view.items.find((i) => i.kind === "code_challenge")!;
    expect(item.code).toEqual({
      language: "javascript",
      task: "write",
      mode: "function",
      entry: "makeCounter",
      starter: COUNTER.starter,
      examples: COUNTER.examples,
      hiddenTestCount: 3,
    });
    const json = JSON.stringify(view);
    expect(json).not.toContain("solution");
    expect(json).not.toContain('"tests"');
    for (const t of COUNTER.tests) expect(json).not.toContain(t.name);
    expect(json).not.toContain("let count = start");
  }, 30_000);

  it("fails the stage with a readable error when the reference still fails after the retry", async () => {
    const setId = await newTargetedSet();
    const unseen = (code: CodeChallenge) => {
      const set = practiceSet(code, OTHER_PROMPTS, 1);
      set.quiz.items[2] = {
        ...set.quiz.items[2]!,
        prompt:
          "Fix nothing yet: write `makeCounter(start)` so repeated calls keep counting upward from the given start value.",
      };
      return set;
    };
    await processPracticeSetJob(
      setId,
      { lastAttempt: false },
      deps([unseen(BROKEN), unseen(BROKEN)]),
    );
    const [row] = await db.select().from(practiceSets).where(eq(practiceSets.id, setId));
    expect(row!.status).toBe("failed");
    expect(row!.error).toMatch(
      /^Claude's practice-set did not pass validation after a retry: item p3: the reference solution fails example 1/,
    );
  }, 30_000);

  it("requires a challenge in the initial quiz of a code topic", async () => {
    // The fixture quiz has no challenge: on a JavaScript topic that is a retry, then a failure.
    const d = deps([reply("quiz-module-1.json"), reply("quiz-module-1.json")]);
    await expect(runQuiz(seed.module1, d)).rejects.toThrow(
      /this is a javascript topic, so include at least 1 code_challenge item; there are 0/,
    );
    expect(d.client.requests[0]!.prompt).toContain(
      "Include 1 or 2 `code_challenge` items in this quiz",
    );
  });
});
