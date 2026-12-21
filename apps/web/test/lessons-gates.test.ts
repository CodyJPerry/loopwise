// The reading gate on every place a module is tested, against real Postgres: while a module's
// lessons are unread (or being written, or failed) the quiz, practice sets, code runs and the
// assessment refuse with the gate's reason; once every lesson is read they work. A mastered module
// is exempt, and the study guide is never gated. No model calls: grading here is by rule, the
// queue is a spy and the sandbox runs a tiny real program. Fixtures are deleted afterwards.
import type { CodeChallenge, QuizItem } from "contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shutdownCodePool } from "@/server/code/pool";
import { db, pool } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  attempts,
  concepts,
  learningTopics,
  moduleLessons,
  pathModules,
  practiceSets,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import {
  startAssessment,
  requestPracticeSet,
  type AssessmentDeps,
} from "@/server/services/assessments";
import { submitAttempt, type AttemptDeps } from "@/server/services/attempts";
import { checkHidden, runExamples } from "@/server/services/code-challenges";
import { getStudyGuide } from "@/server/services/study-guides";
import { markLessonRead } from "@/server/services/lessons";
import { getPracticeSet } from "@/server/services/practice-sets";
import { getModuleQuiz } from "@/server/services/quizzes";
import { FakeLlmClient } from "./helpers/fake-llm";
import { insertLessons } from "./helpers/lessons";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[lessons-gates.test] Postgres is not reachable; skipping integration tests.");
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

const challenge: CodeChallenge = {
  language: "javascript",
  task: "write",
  mode: "function",
  entry: "double",
  starter: "function double(n) {}",
  solution: "function double(n) { return n * 2; }",
  examples: [{ name: "doubles", args: [2], expected: 4, explain: "Times two." }],
  tests: [{ name: "t1", args: [3], expected: 6 }],
};

describe.skipIf(!dbUp)("the reading gate on tested paths", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let mcActivity: string;
  let mcCorrect: number;
  let setId: string;
  let codeActivity: string;
  let lessonIds: string[];
  const queued: string[] = [];
  const now = new Date("2026-12-12T10:00:00Z");

  const attemptDeps = (): AttemptDeps => ({
    db,
    client: new FakeLlmClient([]),
    model: "fake",
    clock: () => now,
  });
  const assessmentDeps = (): AssessmentDeps => ({
    db,
    clock: () => now,
    enqueue: async (name) => {
      queued.push(name);
    },
    client: new FakeLlmClient([]),
    model: "fake",
  });
  const attemptCount = async () =>
    (await db.select().from(attempts).where(eq(attempts.activityId, mcActivity))).length;

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Gate fixture", { lessons: false });
    lessonIds = await insertLessons(db, seed.module1, { count: 2, read: false });

    const rows = await db.select().from(activities).where(eq(activities.moduleId, seed.module1));
    const mc = rows.find((r) => (r.payload as unknown as QuizItem).kind === "multiple_choice")!;
    mcActivity = mc.id;
    mcCorrect = (mc.payload as unknown as { options: { correct?: boolean }[] }).options.findIndex(
      (o) => o.correct,
    );

    const conceptRows = await db.select().from(concepts).where(eq(concepts.topicId, seed.topicId));
    const closureId = conceptRows.find((c) => c.slug === "closure")!.id;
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
    const [code] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: {
          id: "cc1",
          kind: "code_challenge",
          prompt: "Write double(n).",
          concepts: ["closure"],
          anchors: [{ chunk_id: seed.chunks[1]!.id, label: "#closure" }],
          answer: "Multiply.",
          rubric: { full: "Full.", partial: "Partial.", wrong: "Wrong." },
          difficulty: 1,
          code: challenge,
        } as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 0,
        practiceSetId: setId,
      })
      .returning({ id: activities.id });
    codeActivity = code!.id;
    await db.insert(activityConcepts).values({ activityId: codeActivity, conceptId: closureId });
  }, 60_000);

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await shutdownCodePool();
    await pool.end();
  });

  const gated = () =>
    [
      ["a quiz answer", () => submitAttempt(mcActivity, { optionIndex: mcCorrect }, attemptDeps())],
      ["the quiz", () => getModuleQuiz(seed.module1, db)],
      ["a practice set", () => getPracticeSet(setId, db)],
      ["a new practice set", () => requestPracticeSet(seed.module1, undefined, assessmentDeps())],
      [
        "a code run",
        () =>
          runExamples(codeActivity, "function double(n) { return n * 2; }", {
            db,
            runCode: undefined as never,
          }),
      ],
      [
        "a code check",
        () =>
          checkHidden(codeActivity, "function double(n) { return n * 2; }", {
            db,
            runCode: undefined as never,
          }),
      ],
      ["the assessment", () => startAssessment(seed.module1, assessmentDeps())],
    ] as const;

  it.each([["unread lessons", "Read 2 more lessons first."]])(
    "refuses every tested path while %s, with the gate reason, and stores nothing",
    async (_label, reason) => {
      const before = await attemptCount();
      for (const [, call] of gated()) {
        const error = await rejection(call());
        expect(error.message).toBe(reason);
        expect(error.code).toBe("conflict");
      }
      expect(await attemptCount()).toBe(before);
      expect(queued).toHaveLength(0);
      expect(
        await db.select().from(practiceSets).where(eq(practiceSets.moduleId, seed.module1)),
      ).toHaveLength(1);
    },
  );

  it("names how many lessons are left as they are read", async () => {
    await markLessonRead(lessonIds[0]!, { db });
    expect((await rejection(getModuleQuiz(seed.module1, db))).message).toBe(
      "Read 1 more lesson first.",
    );
  });

  it("refuses while lessons are being written or failed", async () => {
    const setStatus = (status: "generating" | "failed") =>
      db.update(moduleLessons).set({ status }).where(eq(moduleLessons.moduleId, seed.module1));
    await setStatus("generating");
    for (const [, call] of gated()) {
      expect((await rejection(call())).message).toBe("Lessons are being written.");
    }
    await setStatus("failed");
    for (const [, call] of gated()) {
      expect((await rejection(call())).message).toBe("Lessons could not be written. Try again.");
    }
    await db
      .update(moduleLessons)
      .set({ status: "ready" })
      .where(eq(moduleLessons.moduleId, seed.module1));
  });

  it("never gates the study guide", async () => {
    const guide = await getStudyGuide(seed.module1, db);
    expect(guide.status).toBeNull();
  });

  it("works once every lesson is read", async () => {
    await markLessonRead(lessonIds[1]!, { db });

    expect((await getModuleQuiz(seed.module1, db)).items.length).toBeGreaterThan(0);
    expect((await getPracticeSet(setId, db)).set.id).toBe(setId);

    const graded = await submitAttempt(mcActivity, { optionIndex: mcCorrect }, attemptDeps());
    expect(graded.score).toBe(1);
    expect(await attemptCount()).toBe(1);

    const run = await runExamples(codeActivity, "function double(n) { return n * 2; }");
    expect(run.status).toBe("ok");
    expect(run.examples.every((e) => e.pass)).toBe(true);
    const check = await checkHidden(codeActivity, "function double(n) { return n * 2; }");
    expect(check).toMatchObject({ passed: 1, total: 1 });

    const practice = await requestPracticeSet(seed.module1, undefined, assessmentDeps());
    expect(practice.practiceSetId).toEqual(expect.any(String));
    expect(queued).toEqual(["generate-practice-set"]);

    // The assessment now gets past the reading gate; it is refused for readiness instead.
    const assessment = await rejection(startAssessment(seed.module1, assessmentDeps()));
    expect(assessment.message).toMatch(/cannot start the assessment yet/i);
    expect(assessment.message).not.toMatch(/lesson/i);
  });

  it("exempts a mastered module, with lessons unread", async () => {
    const other = await seedTopicWithQuiz(db, "Gate fixture mastered", { lessons: false });
    try {
      await insertLessons(db, other.module1, { count: 2, read: false });
      await expect(getModuleQuiz(other.module1, db)).rejects.toThrow("Read 2 more lessons first.");
      await db
        .update(pathModules)
        .set({ masteredAt: new Date("2026-12-09T10:00:00Z") })
        .where(and(eq(pathModules.id, other.module1)));
      expect((await getModuleQuiz(other.module1, db)).items.length).toBeGreaterThan(0);
    } finally {
      await db.delete(learningTopics).where(eq(learningTopics.id, other.topicId));
    }
  });
});
