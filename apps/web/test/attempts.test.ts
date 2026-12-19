// submitAttempt against real Postgres with a fake LlmClient: MC by rule, written by (fake)
// Claude, attempts and mastery rows, the learner read path, and failure handling.
// Skipped (with a reason) when Postgres is unreachable.
import type { QuizItem } from "contracts";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  activities,
  attempts,
  conceptMastery,
  concepts,
  generations,
  learningTopics,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { LlmError } from "@/server/llm/errors";
import { submitAttempt } from "@/server/services/attempts";
import { getTopicMastery } from "@/server/services/mastery";
import { getModuleQuiz } from "@/server/services/quizzes";
import { FakeLlmClient } from "./helpers/fake-llm";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[attempts.test] Postgres is not reachable; skipping integration tests.");
}

describe.skipIf(!dbUp)("submitAttempt", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let written: { id: string; item: QuizItem };
  let mc: { id: string; item: QuizItem };
  const deps = (replies: unknown[]) => ({
    db,
    client: new FakeLlmClient(replies),
    model: "fake-sonnet",
  });

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Attempts fixture");
    const rows = await db
      .select()
      .from(activities)
      .where(eq(activities.moduleId, seed.module1))
      .orderBy(asc(activities.position));
    const items = rows.map((r) => ({ id: r.id, item: r.payload as unknown as QuizItem }));
    written = items.find((i) => i.item.kind === "short_answer")!;
    mc = items.find((i) => i.item.kind === "multiple_choice")!;
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pool.end();
  });

  const masteryOf = async (slug: string) => {
    const [row] = await db
      .select({
        score: conceptMastery.score,
        attempts: conceptMastery.attempts,
        reps: conceptMastery.reps,
      })
      .from(conceptMastery)
      .innerJoin(concepts, eq(concepts.id, conceptMastery.conceptId))
      .where(and(eq(concepts.topicId, seed.topicId), eq(concepts.slug, slug)));
    return row;
  };

  it("serves the quiz without answers, rubrics or correct flags before any attempt", async () => {
    const quiz = await getModuleQuiz(seed.module1);
    expect(quiz.items).toHaveLength(2);
    const json = JSON.stringify(quiz);
    for (const secret of [
      '"answer"',
      '"rubric"',
      '"correct"',
      '"misconception"',
      "Live references to the outer variables, so",
    ]) {
      expect(json).not.toContain(secret);
    }
    expect(quiz.items.every((i) => i.attempts.length === 0)).toBe(true);
  });

  it("grades a correct multiple choice answer by rule and creates mastery", async () => {
    const correctIndex = mc.item.options!.findIndex((o) => o.correct);
    const result = await submitAttempt(mc.id, { optionIndex: correctIndex }, deps([]));
    expect(result).toMatchObject({ score: 1, gradedBy: "rule", conceptsShown: ["closure"] });
    expect(result.reread).toBeUndefined();
    expect(result.reveal.correctOptionIndex).toBe(correctIndex);
    expect(await masteryOf("closure")).toEqual({
      score: expect.closeTo(0.8),
      attempts: 1,
      reps: 1,
    });
  });

  it("explains a wrong multiple choice pick with its misconception and a reread", async () => {
    const wrongIndex = mc.item.options!.findIndex((o) => o.misconception);
    const result = await submitAttempt(mc.id, { optionIndex: wrongIndex }, deps([]));
    expect(result.score).toBe(0);
    expect(result.reveal.misconceptionForChosen).toEqual({
      statement: "A closure copies the values of outer variables when it is created.",
      correction: "A closure keeps live references to the outer variables.",
    });
    expect(result.feedback).toMatch(
      /^Not quite\. The correct answer is: .+\. A closure keeps live references/,
    );
    expect(result.reread).toMatchObject({
      sourceId: seed.sourceId,
      position: 1,
      label: "#closure",
    });
    // 0.8 after the first correct answer, then a wrong one pulls it 40% of the way to 0.
    expect(await masteryOf("closure")).toEqual({
      score: expect.closeTo(0.48),
      attempts: 2,
      reps: 0,
    });
  });

  it("grades a written answer with the model and logs a grading generation", async () => {
    const result = await submitAttempt(
      written.id,
      { text: "It depends on where the function is called." },
      deps([
        {
          score: 0.2,
          feedback: "You described dynamic scope; JavaScript uses where the function is written.",
          concepts_shown: [],
          concepts_missed: ["lexical-scope"],
          reread: { chunk_id: "c1", label: "#lexical-scoping" },
        },
      ]),
    );
    expect(result).toMatchObject({
      score: 0.2,
      gradedBy: "model",
      conceptsMissed: ["lexical-scope"],
    });
    expect(result.reread).toMatchObject({ position: 0, label: "#lexical-scoping" });
    expect(result.reveal.answer).toBe(written.item.answer);
    expect(await masteryOf("lexical-scope")).toMatchObject({
      score: expect.closeTo(0.32),
      attempts: 1,
    });

    const logs = await db.select().from(generations).where(eq(generations.stage, "grading"));
    expect(
      logs.some((g) => g.topicId === seed.topicId && g.model === "fake-sonnet" && g.validationOk),
    ).toBe(true);
  });

  it("does not save the answer when grading is unavailable", async () => {
    const before = await db.select().from(attempts).where(eq(attempts.activityId, written.id));
    const error = await submitAttempt(
      written.id,
      { text: "Where it is written." },
      deps([new LlmError("usage_limit", "429")]),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceError);
    expect((error as ServiceError).message).toMatch(/usage limit.*not saved/);
    const after = await db.select().from(attempts).where(eq(attempts.activityId, written.id));
    expect(after).toHaveLength(before.length);
  });

  it("rejects a response of the wrong shape for the item kind", async () => {
    await expect(submitAttempt(mc.id, { text: "live refs" }, deps([]))).rejects.toThrow(/Pick one/);
    await expect(submitAttempt(written.id, { optionIndex: 0 }, deps([]))).rejects.toThrow(
      /text box/,
    );
    await expect(submitAttempt(mc.id, { optionIndex: 9 }, deps([]))).rejects.toThrow(
      /listed options/,
    );
    await expect(submitAttempt(written.id, { text: "  " }, deps([]))).rejects.toThrow();
  });

  it("returns attempts with results on the quiz read path, and mastery weakest first", async () => {
    const quiz = await getModuleQuiz(seed.module1);
    const mcView = quiz.items.find((i) => i.activityId === mc.id)!;
    expect(mcView.attempts.map((a) => a.score)).toEqual([1, 0]);
    expect(mcView.attempts[1]!.reveal.correctOptionIndex).toBeTypeOf("number");

    const mastery = await getTopicMastery(seed.topicId);
    expect(mastery.slice(0, 2).map((m) => [m.slug, m.score])).toEqual([
      ["lexical-scope", expect.closeTo(0.32)],
      ["closure", expect.closeTo(0.48)],
    ]);
    expect(mastery.slice(2).every((m) => m.score === null && m.attempts === 0)).toBe(true);
  });
});
