// Code challenge services: language detection, the score formula, Run / Check / Submit through the
// real sandbox runner (and a fake one for failure paths), no leaks, written evidence.
// Postgres-backed parts are skipped when Postgres is unreachable.
import type { CodeChallenge, QuizItem } from "contracts";
import { asc, eq, inArray } from "drizzle-orm";
import { RunnerBusyError, type RunInput, type RunResult } from "runner";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  conceptMastery,
  concepts,
  learningTopics,
  practiceSets,
  sourceChunks,
  sources,
} from "@/server/db/schema";
import { shutdownCodePool } from "@/server/code/pool";
import { ServiceError } from "@/server/errors";
import { getConceptEvidence } from "@/server/progress/evidence";
import {
  codeChallengeScore,
  EXPLANATION_WEIGHT,
  FAILING_CAP,
  PASS_BASE,
} from "@/server/progress/code-score";
import {
  answerAssessmentItem,
  getAssessment,
  type AssessmentDeps,
} from "@/server/services/assessments";
import { submitAttempt, type AttemptDeps } from "@/server/services/attempts";
import {
  backfillCodeLanguages,
  detectAndStoreCodeLanguage,
  detectCodeLanguage,
  getTopicCodeLanguage,
  setTopicCodeLanguage,
} from "@/server/services/code-language";
import {
  checkHidden,
  HIDDEN_ERROR_MESSAGE,
  runExamples,
  type CodeRunner,
} from "@/server/services/code-challenges";
import { getModuleQuiz, loadLearnerItems } from "@/server/services/quizzes";
import { getLearningPath } from "@/server/services/generation";
import { createTopic, updateTopic } from "@/server/services/topics";
import { FakeLlmClient } from "./helpers/fake-llm";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[code-challenges.test] Postgres is not reachable; skipping integration tests.");
}

async function rejection(promise: Promise<unknown>): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

// ─── The score formula ───────────────────────────────────────────────────────

describe("codeChallengeScore", () => {
  const score = (passed: number, total: number, explanation: number) =>
    codeChallengeScore({ passed, total, explanation }).score;

  it("all tests pass: 0.6 + 0.4 * explanation, so working code with no explanation is 0.6", () => {
    expect(score(5, 5, 0)).toBe(PASS_BASE);
    expect(score(5, 5, 0.5)).toBe(0.8);
    expect(score(5, 5, 1)).toBe(1);
  });

  it("working code needs an explanation of at least 0.5 to reach the 0.8 mastery threshold", () => {
    expect(score(5, 5, 0.49)).toBeLessThan(0.8);
    expect(score(5, 5, 0.5)).toBeGreaterThanOrEqual(0.8);
  });

  it("failing code is capped at 0.5 however good the explanation", () => {
    expect(score(4, 5, 1)).toBe(FAILING_CAP);
    expect(score(0, 5, 1)).toBe(EXPLANATION_WEIGHT);
    expect(score(3, 5, 1)).toBe(FAILING_CAP);
  });

  it("partial credit scales with the test fraction below the cap", () => {
    expect(score(1, 5, 0)).toBeCloseTo(0.12, 9);
    expect(score(2, 5, 0.5)).toBeCloseTo(0.44, 9);
    expect(score(0, 5, 0)).toBe(0);
  });

  it("never reaches the pass line unless every test passes", () => {
    for (let passed = 0; passed < 8; passed += 1) {
      expect(score(passed, 8, 1)).toBeLessThan(0.8);
    }
  });

  it("is safe on odd input: no tests, out-of-range counts and scores, NaN", () => {
    expect(score(0, 0, 1)).toBe(EXPLANATION_WEIGHT);
    expect(codeChallengeScore({ passed: 0, total: 0, explanation: 1 }).parts.allPassed).toBe(false);
    expect(score(9, 5, 2)).toBe(1);
    expect(score(-3, 5, Number.NaN)).toBe(0);
  });
});

// ─── Language detection ──────────────────────────────────────────────────────

describe("detectCodeLanguage", () => {
  const fence = (tag: string, body: string) => `Some prose.\n\n\`\`\`${tag}\n${body}\n\`\`\`\n`;

  it("counts tagged fences, including aliases", () => {
    expect(detectCodeLanguage([fence("js", "x"), fence("javascript", "y")]).language).toBe(
      "javascript",
    );
    expect(detectCodeLanguage([fence("py", "x"), fence("python3", "y")]).language).toBe("python");
    expect(detectCodeLanguage([fence("ts", "x"), fence("tsx", "y")]).language).toBe("typescript");
  });

  it("falls back to keywords in untagged fences (the closures fixture style)", () => {
    const closures = fence(
      "",
      "function makeCounter() {\n  let count = 0;\n  return () => ++count;\n}\nconsole.log(makeCounter()());",
    );
    expect(detectCodeLanguage([closures]).language).toBe("javascript");
    const py = fence(
      "",
      "def make_counter():\n    count = 0\n    def inc():\n        return count\n    return inc\n\nprint(make_counter()())",
    );
    expect(detectCodeLanguage([py]).language).toBe("python");
  });

  it("ignores prose and fences tagged with other languages", () => {
    expect(
      detectCodeLanguage([
        "We import a lot of things and print(the) results, def not code. const is a word.",
        fence("bash", "npm install"),
        fence("json", '{"a": 1}'),
      ]).language,
    ).toBeNull();
  });

  it("returns null when the evidence is thin or ambiguous", () => {
    expect(detectCodeLanguage([]).language).toBeNull();
    expect(detectCodeLanguage([fence("js", "x"), fence("py", "y")]).language).toBeNull();
    expect(detectCodeLanguage([fence("", "let x")]).language).toBeNull();
  });

  it("picks TypeScript when type markers sit beside JavaScript keywords", () => {
    const ts = fence(
      "",
      "interface Counter { next(): number }\nfunction make(start: number): Counter {\n  const c = { next: () => start };\n  return c;\n}",
    );
    expect(detectCodeLanguage([ts]).language).toBe("typescript");
  });

  it("handles ~~~ fences and an unclosed fence", () => {
    expect(detectCodeLanguage(["~~~py\nx\n~~~\n~~~python\ny\n~~~"]).language).toBe("python");
    expect(detectCodeLanguage(["```js\nconst a = 1;\n``` \n```js\nconst b = 2;"]).language).toBe(
      "javascript",
    );
  });
});

// ─── Stored language, the Edit topic setting ─────────────────────────────────

describe.skipIf(!dbUp)("topic code language", () => {
  const made: string[] = [];
  afterAll(async () => {
    for (const id of made) await db.delete(learningTopics).where(eq(learningTopics.id, id));
  });

  async function topicWithChunk(text: string) {
    const topic = await createTopic({ title: "Lang fixture", depth: "skim" });
    made.push(topic.id);
    const [source] = await db
      .insert(sources)
      .values({ topicId: topic.id, type: "text", origin: "paste", status: "ready", title: "s" })
      .returning();
    await db.insert(sourceChunks).values({
      sourceId: source!.id,
      position: 0,
      anchorKind: "heading",
      anchorLabel: "#a",
      anchorValue: "a",
      text,
      tokenCount: 10,
    });
    return topic.id;
  }

  it("detects, stores 'detected', and never overwrites a user choice", async () => {
    const id = await topicWithChunk("```python\nx = 1\n```\n```python\ny = 2\n```");
    expect(await getTopicCodeLanguage(id)).toBeNull();
    expect(await detectAndStoreCodeLanguage(id)).toBe("python");
    const [row] = await db.select().from(learningTopics).where(eq(learningTopics.id, id));
    expect(row).toMatchObject({ codeLanguage: "python", codeLanguageSource: "detected" });

    await setTopicCodeLanguage(id, "javascript");
    expect(await detectAndStoreCodeLanguage(id)).toBe("javascript");
    await setTopicCodeLanguage(id, "none");
    expect(await detectAndStoreCodeLanguage(id)).toBeNull();
    expect(await getTopicCodeLanguage(id)).toBeNull();
    const [none] = await db.select().from(learningTopics).where(eq(learningTopics.id, id));
    expect(none?.codeLanguageSource).toBe("user");

    await setTopicCodeLanguage(id, "auto");
    expect(await getTopicCodeLanguage(id)).toBe("python");
  });

  it("is set through updateTopic, and an omitted field leaves it alone", async () => {
    const id = await topicWithChunk("no code here");
    await updateTopic(id, { title: "Renamed", depth: "skim", codeLanguage: "typescript" });
    expect(await getTopicCodeLanguage(id)).toBe("typescript");
    await updateTopic(id, { title: "Renamed again", depth: "learn" });
    expect(await getTopicCodeLanguage(id)).toBe("typescript");
    await rejection(setTopicCodeLanguage(id, "cobol" as never));
  });

  it("'auto' on an already detected topic leaves detection alone", async () => {
    const id = await topicWithChunk("```python\nx = 1\n```\n```python\ny = 2\n```");
    await detectAndStoreCodeLanguage(id);
    // Blank this topic's own chunk text: a rerun would now detect nothing and store null.
    const own = db.select({ id: sources.id }).from(sources).where(eq(sources.topicId, id));
    await db
      .update(sourceChunks)
      .set({ text: "no code" })
      .where(inArray(sourceChunks.sourceId, own));
    await updateTopic(id, { title: "Title only", depth: "skim", codeLanguage: "auto" });
    expect(await getTopicCodeLanguage(id)).toBe("python");
  });

  it("backfills topics with no value yet", async () => {
    const id = await topicWithChunk("```js\na\n```\n```js\nb\n```");
    await db
      .update(learningTopics)
      .set({ codeLanguage: null, codeLanguageSource: null })
      .where(eq(learningTopics.id, id));
    await backfillCodeLanguages(db);
    expect(await getTopicCodeLanguage(id)).toBe("javascript");
  });

  it("rejects values outside the allowed set at the database", async () => {
    const id = await topicWithChunk("x");
    await expect(
      db
        .update(learningTopics)
        .set({ codeLanguage: "cobol" as never })
        .where(eq(learningTopics.id, id)),
    ).rejects.toThrow();
  });
});

// ─── Run, Check, Submit ──────────────────────────────────────────────────────

const SOLUTION_MARKER = "SOLUTION_MARKER_7731";
const HIDDEN_MARKER = "hidden-name-marker-5519";

const challenge: CodeChallenge = {
  language: "javascript",
  task: "write",
  mode: "function",
  entry: "makeCounter",
  starter: "function makeCounter(start = 0) {\n  // your code\n}",
  solution: `// ${SOLUTION_MARKER}\nfunction makeCounter(start = 0) { let n = start; return () => ++n; }`,
  examples: [
    { name: "counts up", args: [], calls: [[], [], []], expected: [1, 2, 3], explain: "Adds one." },
  ],
  tests: [
    { name: `${HIDDEN_MARKER} a`, args: [], calls: [[], []], expected: [1, 2] },
    { name: `${HIDDEN_MARKER} b`, args: [10], calls: [[], []], expected: [11, 12] },
    { name: `${HIDDEN_MARKER} c`, args: [5], calls: [[]], expected: [654321] },
  ],
};

const correctCode = "function makeCounter(start = 0) { let n = start; return () => ++n; }";
// Passes the example and two hidden tests, fails the third.
const partialCode = correctCode;
const wrongCode = "function makeCounter(start = 0) { return () => start; }";
const explanation =
  "The returned arrow function closes over the variable n, so each call increments the same shared binding instead of starting again.";

const explanationGrade =
  (score: number): AttemptDeps["gradeExplanation"] =>
  async () =>
    ({
      score,
      verdict: score >= 0.7 ? "full" : "partial",
      concepts_shown: [],
      concepts_missed: [],
      feedback: "Explanation feedback.",
    }) as never;

describe.skipIf(!dbUp)("code challenge submissions", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let module2: string;
  let closureId: string;
  let setId: string;
  let practiceId: string;
  let locked: string;
  let assessmentId: string;
  let assessmentActivity: string;
  const now = new Date("2026-12-12T10:00:00Z");

  const item = (): QuizItem =>
    ({
      id: "cc1",
      kind: "code_challenge",
      prompt: "Write makeCounter(start = 0): each call returns the next number.",
      concepts: ["closure"],
      anchors: [{ chunk_id: seed.chunks[1]!.id, label: "#closure" }],
      answer: "The inner function keeps a reference to n.",
      rubric: { full: "Full.", partial: "Partial.", wrong: "Wrong." },
      difficulty: 1,
      code: challenge,
    }) as unknown as QuizItem;

  const attemptDeps = (extra: Partial<AttemptDeps> = {}): AttemptDeps => ({
    db,
    client: new FakeLlmClient([]),
    model: "fake",
    clock: () => now,
    gradeExplanation: explanationGrade(1),
    ...extra,
  });

  const assessmentDeps = (extra: Partial<AssessmentDeps> = {}): AssessmentDeps => ({
    db,
    clock: () => now,
    enqueue: async () => {},
    client: new FakeLlmClient([]),
    model: "fake",
    gradeExplanation: explanationGrade(1),
    ...extra,
  });

  async function plant(
    moduleId: string,
    where: { practiceSetId?: string; assessmentId?: string; position: number },
  ): Promise<string> {
    const [row] = await db
      .insert(activities)
      .values({
        moduleId,
        mode: where.assessmentId ? "assessment" : "quiz",
        payload: item() as unknown as Record<string, unknown>,
        difficulty: 1,
        position: where.position,
        practiceSetId: where.practiceSetId ?? null,
        assessmentId: where.assessmentId ?? null,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: row!.id, conceptId: closureId });
    return row!.id;
  }

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Code challenge fixture");
    const path = await getLearningPath(seed.topicId);
    module2 = path.modules[1]!.id;
    const conceptRows = await db.select().from(concepts).where(eq(concepts.topicId, seed.topicId));
    closureId = conceptRows.find((c) => c.slug === "closure")!.id;
    const [set] = await db
      .insert(practiceSets)
      .values({
        moduleId: seed.module1,
        reason: "targeted",
        conceptIds: [closureId],
        status: "ready",
      })
      .returning({ id: practiceSets.id });
    setId = set!.id;
    practiceId = await plant(seed.module1, { practiceSetId: setId, position: 0 });
    locked = await plant(module2, { position: 0 });
    const [assessment] = await db
      .insert(assessments)
      .values({ moduleId: seed.module1, attemptNumber: 1, status: "in_progress", startedAt: now })
      .returning({ id: assessments.id });
    assessmentId = assessment!.id;
    assessmentActivity = await plant(seed.module1, { assessmentId, position: 0 });
  }, 60_000);

  afterAll(async () => {
    await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await shutdownCodePool();
  });

  it("learner views never include tests or the solution", async () => {
    const items = await loadLearnerItems(db, seed.module1, eq(activities.practiceSetId, setId));
    const view = items.find((i) => i.activityId === practiceId)!;
    expect(view.code).toBeDefined();
    const text = JSON.stringify(view);
    expect(text).not.toContain(SOLUTION_MARKER);
    expect(text).not.toContain(HIDDEN_MARKER);
    expect(text).not.toContain("654321");
    expect(text).not.toContain("inner function keeps a reference");
    const quiz = JSON.stringify(await getModuleQuiz(seed.module1, db));
    expect(quiz).not.toContain(SOLUTION_MARKER);
    expect(quiz).not.toContain(HIDDEN_MARKER);
  });

  it("Run returns the visible examples with expected and got, and stores nothing", async () => {
    const mine = () => db.select().from(attempts).where(eq(attempts.activityId, practiceId));
    const before = await mine();
    const pass = await runExamples(practiceId, correctCode);
    expect(pass.status).toBe("ok");
    expect(pass.examples).toEqual([
      { index: 0, name: "counts up", pass: true, expected: [1, 2, 3], got: [1, 2, 3] },
    ]);
    const fail = await runExamples(practiceId, wrongCode);
    expect(fail.examples[0]).toMatchObject({ pass: false, expected: [1, 2, 3], got: [0, 0, 0] });
    expect(JSON.stringify(fail)).not.toContain("654321");
    expect(await mine()).toHaveLength(before.length);
  });

  it("Run reports a syntax error per example without crashing, and refuses a locked module", async () => {
    const broken = await runExamples(practiceId, "function makeCounter( {");
    expect(broken.examples[0]?.pass).toBe(false);
    expect(broken.examples[0]?.error).toBeTruthy();
    const error = await rejection(runExamples(locked, correctCode));
    expect(error.code ?? error.message).toBeTruthy();
    await rejection(runExamples(practiceId, "   "));
    await rejection(runExamples("not-a-uuid", correctCode));
  });

  it("Check returns pass or fail per hidden test, expected and got only for the first failure, and no names", async () => {
    const ok = await checkHidden(practiceId, correctCode);
    expect(ok).toMatchObject({ passed: 2, total: 3, couldNotFinish: false });
    expect(ok.outcomes.map((o) => o.label)).toEqual([
      "hidden test 1 of 3",
      "hidden test 2 of 3",
      "hidden test 3 of 3",
    ]);
    expect(ok.firstFailure).toMatchObject({ label: "hidden test 3 of 3", expected: [654321] });
    expect(JSON.stringify(ok)).not.toContain(HIDDEN_MARKER);
    const worse = await checkHidden(practiceId, wrongCode);
    expect(worse.passed).toBe(0);
    expect(worse.firstFailure?.label).toBe("hidden test 1 of 3");
    // Only the first failure carries a value: later failing tests are pass/fail only.
    expect(JSON.stringify(worse).match(/"expected"/g)).toHaveLength(1);
  });

  it("Check is refused in assessments and for locked modules", async () => {
    const assessment = await rejection(checkHidden(assessmentActivity, correctCode));
    expect(assessment.message).toMatch(/assessment/i);
    await rejection(checkHidden(locked, correctCode));
  });

  it("Run is allowed in an assessment in progress and refused once it is over", async () => {
    expect((await runExamples(assessmentActivity, correctCode)).examples[0]?.pass).toBe(true);
    await db.update(assessments).set({ status: "failed" }).where(eq(assessments.id, assessmentId));
    await rejection(runExamples(assessmentActivity, correctCode));
    await db
      .update(assessments)
      .set({ status: "in_progress" })
      .where(eq(assessments.id, assessmentId));
  });

  it("refuses an explanation shorter than the minimum and stores nothing", async () => {
    const error = await rejection(
      submitAttempt(practiceId, { code: correctCode, explanation: "It works." }, attemptDeps()),
    );
    expect(error.message).toMatch(/at least 15 words/);
    expect(
      await db.select().from(attempts).where(eq(attempts.activityId, practiceId)),
    ).toHaveLength(0);
  });

  it("Submit stores one attempt: server-run hidden tests, graded explanation, score formula", async () => {
    const result = await submitAttempt(
      practiceId,
      { code: partialCode, explanation },
      attemptDeps({ gradeExplanation: explanationGrade(1) }),
    );
    // 2 of 3 hidden tests pass: capped below the pass line even with a perfect explanation.
    expect(result.score).toBe(FAILING_CAP);
    expect(result.code?.tests).toMatchObject({ passed: 2, total: 3, couldNotFinish: false });
    expect(result.code?.tests.firstFailure?.label).toBe("hidden test 3 of 3");
    expect(result.code?.scoreParts).toMatchObject({ passed: 2, total: 3, allPassed: false });
    expect(result.feedback).toContain("2 of 3 hidden tests pass");
    expect(result.reveal.solution).toContain(SOLUTION_MARKER);
    expect(result.gradedBy).toBe("model");
    const stored = await db.select().from(attempts).where(eq(attempts.activityId, practiceId));
    expect(stored).toHaveLength(1);
    expect(stored[0]?.response).toEqual({ code: partialCode, explanation });
  });

  it("a code challenge counts as written evidence", async () => {
    const evidence = (await getConceptEvidence(db, [closureId], "UTC")).get(closureId)!;
    expect(evidence.writtenAttempts).toBeGreaterThanOrEqual(1);
  });

  it("all tests passing plus a strong explanation scores 0.6 + 0.4 * explanation", async () => {
    // Replace the planted hidden test that this code cannot pass: a fresh challenge that it can.
    const easy: CodeChallenge = { ...challenge, tests: challenge.tests.slice(0, 2) };
    const [row] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: { ...item(), code: easy } as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 1,
        practiceSetId: setId,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: row!.id, conceptId: closureId });
    const result = await submitAttempt(
      row!.id,
      { code: correctCode, explanation },
      attemptDeps({ gradeExplanation: explanationGrade(0.5) }),
    );
    expect(result.score).toBeCloseTo(PASS_BASE + EXPLANATION_WEIGHT * 0.5, 9);
    expect(result.code?.scoreParts.allPassed).toBe(true);
    expect(result.feedback).toContain("All 2 hidden tests pass");
  });

  it("a runner timeout during Submit is stored as 'tests could not finish', not as a crash", async () => {
    const [row] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: item() as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 2,
        practiceSetId: setId,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: row!.id, conceptId: closureId });
    const timesOut: CodeRunner = async (input: RunInput): Promise<RunResult> => ({
      status: "timeout",
      results: input.cases.map((c) => ({ index: c.index, visible: c.visible, pass: false })),
      stdout: "",
      durationMs: 6000,
      error: "Stopped: it ran too long",
    });
    const result = await submitAttempt(
      row!.id,
      { code: "while (true) {}", explanation },
      attemptDeps({ runCode: timesOut, gradeExplanation: explanationGrade(1) }),
    );
    expect(result.code?.tests).toMatchObject({ passed: 0, total: 3, couldNotFinish: true });
    expect(result.code?.tests.firstFailure).toBeUndefined();
    expect(result.feedback).toContain("could not finish");
    expect(result.score).toBe(EXPLANATION_WEIGHT);
    expect(await db.select().from(attempts).where(eq(attempts.activityId, row!.id))).toHaveLength(
      1,
    );

    // The same when the runner itself throws (crash, busy queue).
    const [row2] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: item() as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 3,
        practiceSetId: setId,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: row2!.id, conceptId: closureId });
    const crashes: CodeRunner = async () => {
      throw new Error("The runner is busy. Try again in a moment.");
    };
    const crashed = await submitAttempt(
      row2!.id,
      { code: correctCode, explanation },
      attemptDeps({ runCode: crashes }),
    );
    expect(crashed.code?.tests.couldNotFinish).toBe(true);
    expect(crashed.code?.tests.passed).toBe(0);
  });

  it("a real infinite loop is stopped and stored the same way", async () => {
    const [row] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: item() as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 4,
        practiceSetId: setId,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: row!.id, conceptId: closureId });
    const result = await submitAttempt(
      row!.id,
      { code: "function makeCounter() { while (true) {} }", explanation },
      attemptDeps(),
    );
    expect(result.code?.tests.couldNotFinish).toBe(true);
    expect(result.score).toBe(EXPLANATION_WEIGHT);
  }, 30_000);

  it("hidden runs never return guest output: a guest that logs its inputs reveals nothing", async () => {
    const logger: CodeChallenge = {
      ...challenge,
      language: "javascript",
      starter: "function makeCounter() {}",
      solution: correctCode,
    };
    const [row] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: { ...item(), code: logger } as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 5,
        practiceSetId: setId,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: row!.id, conceptId: closureId });
    const spy =
      "function makeCounter(start) { console.log('IN' + 'PUTS ' + JSON.stringify(arguments) + ' LOG' + 'GED'); throw new Error('boom ' + start); }";
    const check = await checkHidden(row!.id, spy);
    const checkText = JSON.stringify(check);
    expect(checkText).not.toContain("INPUTS");
    expect(checkText).not.toContain("LOGGED");
    // Only the first failing test carries any detail; later failures are pass or fail only.
    expect(check.outcomes.every((o) => Object.keys(o).sort().join() === "label,pass")).toBe(true);
    expect(checkText).not.toContain("boom");
    expect(check.firstFailure?.error).toBe(HIDDEN_ERROR_MESSAGE);
    const submitted = await submitAttempt(
      row!.id,
      { code: spy, explanation },
      attemptDeps({ gradeExplanation: explanationGrade(0) }),
    );
    expect(JSON.stringify(submitted)).not.toContain("INPUTS");
    expect(JSON.stringify(submitted)).not.toContain("boom undefined");
    expect(submitted.code?.tests.firstFailure?.error).toBe(HIDDEN_ERROR_MESSAGE);
  });

  it("a busy runner is a friendly 'try again' error and stores nothing", async () => {
    const busy: CodeRunner = async () => {
      throw new RunnerBusyError();
    };
    const [row] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: item() as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 6,
        practiceSetId: setId,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: row!.id, conceptId: closureId });
    for (const call of [
      () => runExamples(row!.id, correctCode, { db, runCode: busy }),
      () => checkHidden(row!.id, correctCode, { db, runCode: busy }),
      () =>
        submitAttempt(row!.id, { code: correctCode, explanation }, attemptDeps({ runCode: busy })),
    ]) {
      const error = await rejection(call());
      expect(error.message).toBe("The code runner is busy. Try again in a moment.");
    }
    expect(await db.select().from(attempts).where(eq(attempts.activityId, row!.id))).toHaveLength(
      0,
    );
  });

  it("rejects a text-only or option answer for a code challenge, and code for a normal item", async () => {
    await rejection(submitAttempt(practiceId, { text: "words" }, attemptDeps()));
    await rejection(submitAttempt(practiceId, { optionIndex: 0 }, attemptDeps()));
    const quizRows = await db
      .select()
      .from(activities)
      .where(eq(activities.moduleId, seed.module1))
      .orderBy(asc(activities.position));
    const plain = quizRows.find((r) => (r.payload as unknown as QuizItem).kind === "short_answer")!;
    await rejection(submitAttempt(plain.id, { code: "x", explanation }, attemptDeps()));
  });

  it("an assessment answer to a code challenge returns only 'saved' and leaks nothing", async () => {
    const mastery = JSON.stringify(
      await db.select().from(conceptMastery).where(eq(conceptMastery.conceptId, closureId)),
    );
    const result = await answerAssessmentItem(
      assessmentId,
      assessmentActivity,
      { code: correctCode, explanation },
      assessmentDeps(),
    );
    expect(Object.keys(result).sort()).toEqual(["answered", "saved", "total"]);
    const text = JSON.stringify(result);
    for (const secret of [SOLUTION_MARKER, HIDDEN_MARKER, "654321", "hidden test", "score"]) {
      expect(text).not.toContain(secret);
    }
    // Stored, but mastery is untouched until hand-in.
    expect(
      await db.select().from(attempts).where(eq(attempts.activityId, assessmentActivity)),
    ).toHaveLength(1);
    expect(
      JSON.stringify(
        await db.select().from(conceptMastery).where(eq(conceptMastery.conceptId, closureId)),
      ),
    ).toBe(mastery);
    // The assessment page's view, with an answer saved, still has no tests, solution or grade.
    const view = JSON.stringify(await getAssessment(assessmentId, assessmentDeps()));
    expect(view).toContain("makeCounter");
    expect(view).not.toContain(SOLUTION_MARKER);
    expect(view).not.toContain(HIDDEN_MARKER);
  });
});
