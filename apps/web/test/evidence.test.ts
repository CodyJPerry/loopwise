// Evidence queries and the injected clock, against real Postgres with a fixture topic of their
// own (so parallel test files do not collide). Skipped when Postgres is unreachable.
import type { QuizItem } from "contracts";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import { activities, attempts, conceptMastery, concepts, learningTopics } from "@/server/db/schema";
import {
  countWrittenAttemptsSince,
  getConceptEvidence,
  getModuleConceptEvidence,
  localDayKey,
} from "@/server/progress/evidence";
import { submitAttempt } from "@/server/services/attempts";
import { FakeLlmClient } from "./helpers/fake-llm";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[evidence.test] Postgres is not reachable; skipping integration tests.");
}

const NY = "America/New_York";

describe("localDayKey", () => {
  it("assigns the local calendar day, not the UTC day", () => {
    const lateEvening = new Date("2026-12-20T04:30:00Z"); // 23:30 on Dec 19 in New York
    const justAfterMidnight = new Date("2026-12-20T05:30:00Z"); // 00:30 on Dec 20 in New York
    expect(localDayKey(lateEvening, NY)).toBe("2026-12-19");
    expect(localDayKey(justAfterMidnight, NY)).toBe("2026-12-20");
    expect(localDayKey(lateEvening, "UTC")).toBe("2026-12-20");
    expect(localDayKey(justAfterMidnight, "UTC")).toBe("2026-12-20");
  });

  it("handles zones ahead of UTC", () => {
    expect(localDayKey(new Date("2026-12-19T20:00:00Z"), "Asia/Tokyo")).toBe("2026-12-20");
  });
});

describe.skipIf(!dbUp)("progress evidence (real Postgres)", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let written: { id: string; item: QuizItem };
  let mc: { id: string; item: QuizItem };
  let closureId: string; // covered by the multiple-choice item
  let scopeId: string; // covered by the written item

  const insertAttempt = async (activityId: string, at: Date, score = 1) => {
    await db.insert(attempts).values({
      activityId,
      response: { text: "x" },
      score,
      feedback: {},
      createdAt: at,
    });
  };

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Evidence fixture");
    const rows = await db
      .select()
      .from(activities)
      .where(eq(activities.moduleId, seed.module1))
      .orderBy(asc(activities.position));
    const items = rows.map((r) => ({ id: r.id, item: r.payload as unknown as QuizItem }));
    written = items.find((i) => i.item.kind === "short_answer")!;
    mc = items.find((i) => i.item.kind === "multiple_choice")!;

    const conceptRows = await db.select().from(concepts).where(eq(concepts.topicId, seed.topicId));
    closureId = conceptRows.find((c) => c.slug === "closure")!.id;
    scopeId = conceptRows.find((c) => c.slug === "lexical-scope")!.id;
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pool.end();
  });

  it("returns empty evidence for concepts with no attempts", async () => {
    const evidence = await getConceptEvidence(db, [closureId, scopeId], NY);
    expect(evidence.get(closureId)).toEqual({ score: null, writtenAttempts: 0, distinctDays: 0 });
    expect(evidence.get(scopeId)).toEqual({
      score: null,
      writtenAttempts: 0,
      distinctDays: 0,
    });
    expect((await getConceptEvidence(db, [], NY)).size).toBe(0);
  });

  it("counts written attempts by payload kind and distinct local days across midnight", async () => {
    // Written item (lexical-scope): 23:30 and 00:30 New York time are one hour apart but on
    // different local days; the third shares the second's day.
    await insertAttempt(written.id, new Date("2026-12-20T04:30:00Z"));
    await insertAttempt(written.id, new Date("2026-12-20T05:30:00Z"));
    await insertAttempt(written.id, new Date("2026-12-20T17:00:00Z"));
    // Multiple-choice item (closure): a day, but never a written answer.
    await insertAttempt(mc.id, new Date("2026-12-22T15:00:00Z"));

    const scope = (await getConceptEvidence(db, [scopeId], NY)).get(scopeId)!;
    expect(scope.writtenAttempts).toBe(3);
    expect(scope.distinctDays).toBe(2); // Dec 19 and Dec 20 in New York

    const closure = (await getConceptEvidence(db, [closureId], NY)).get(closureId)!;
    expect(closure.writtenAttempts).toBe(0);
    expect(closure.distinctDays).toBe(1);

    // The same instants all fall on Dec 20 in UTC.
    const scopeUtc = (await getConceptEvidence(db, [scopeId], "UTC")).get(scopeId)!;
    expect(scopeUtc.distinctDays).toBe(1);
  });

  it("reads the score from concept_mastery", async () => {
    await db.insert(conceptMastery).values({ conceptId: closureId, score: 0.75, attempts: 4 });
    const closure = (await getConceptEvidence(db, [closureId], NY)).get(closureId)!;
    expect(closure.score).toBeCloseTo(0.75);
  });

  it("returns evidence for every concept of a module, with names", async () => {
    const evidence = await getModuleConceptEvidence(db, seed.module1, NY);
    expect(evidence.length).toBeGreaterThan(0);
    const scope = evidence.find((e) => e.slug === "lexical-scope")!;
    expect(scope.conceptId).toBe(scopeId);
    expect(scope.name).toBeTruthy();
    expect(scope.evidence.writtenAttempts).toBe(3);
    const names = evidence.map((e) => e.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("counts written attempts since a moment (prescription progress)", async () => {
    const since = new Date("2026-12-20T05:00:00Z");
    const counts = await countWrittenAttemptsSince(db, [scopeId, closureId], since);
    // 05:30 and 17:00 written attempts qualify; the 04:30 one does not, and MC never counts.
    expect(counts.get(scopeId)).toBe(2);
    expect(counts.get(closureId)).toBe(0);
    expect((await countWrittenAttemptsSince(db, [], since)).size).toBe(0);
  });

  it("stamps attempts and mastery with the injected clock", async () => {
    const instant = new Date("2027-01-05T09:15:00Z");
    const correct = mc.item.options!.findIndex((o) => o.correct);
    const deps = { db, client: new FakeLlmClient([]), model: "fake", clock: () => instant };
    const result = await submitAttempt(mc.id, { optionIndex: correct }, deps);

    expect(result.createdAt.toISOString()).toBe(instant.toISOString());
    const [row] = await db.select().from(attempts).where(eq(attempts.id, result.attemptId));
    expect(row!.createdAt.toISOString()).toBe(instant.toISOString());
    const [mastery] = await db
      .select()
      .from(conceptMastery)
      .where(eq(conceptMastery.conceptId, closureId));
    expect(mastery!.lastReviewedAt!.toISOString()).toBe(instant.toISOString());

    // The injected-day attempt is visible to the evidence query.
    const closure = (await getConceptEvidence(db, [closureId], NY)).get(closureId)!;
    expect(closure.distinctDays).toBe(2); // Dec 22 (inserted) and Jan 5 (injected clock)
  });
});
