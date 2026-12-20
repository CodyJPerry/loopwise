// The topic heatmap read: shape, states, staleness in local days, sealed assessment answers, and a
// single-query design (the number of statements must not grow with the number of concepts).
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  conceptMastery,
  concepts,
  learningTopics,
  moduleConcepts,
  pathModules,
} from "@/server/db/schema";
import { getTopicHeatmap } from "@/server/services/review";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

vi.hoisted(() => {
  process.env.LOOPWISE_TIMEZONE = "UTC";
});

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[heatmap.test] Postgres is not reachable; skipping integration tests.");
}

const at = (dayOffset: number, hour = 10) => new Date(Date.UTC(2026, 11, 1 + dayOffset, hour));

describe.skipIf(!dbUp)("topic heatmap", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let scopeId: string;
  let closureId: string;
  let module2Id: string;
  const now = at(10);

  const attemptOn = (activityId: string, createdAt: Date) =>
    db
      .insert(attempts)
      .values({ activityId, response: { text: "x" }, score: 0.9, feedback: {}, createdAt });

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Heatmap fixture");
    const rows = await db.select().from(concepts).where(eq(concepts.topicId, seed.topicId));
    scopeId = rows.find((c) => c.slug === "lexical-scope")!.id;
    closureId = rows.find((c) => c.slug === "closure")!.id;
    const modules = await db
      .select({ id: pathModules.id, position: pathModules.position })
      .from(pathModules)
      .innerJoin(moduleConcepts, eq(moduleConcepts.moduleId, pathModules.id))
      .where(eq(moduleConcepts.conceptId, closureId));
    module2Id = modules.find((m) => m.id !== seed.module1)?.id ?? seed.module1;
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pool.end();
  });

  it("groups concepts by module in path order and marks never-answered concepts", async () => {
    const heatmap = await getTopicHeatmap(seed.topicId, () => now, db);
    expect(heatmap.map((m) => m.position)).toEqual([...heatmap.map((m) => m.position)].sort());
    const all = heatmap.flatMap((m) => m.concepts);
    expect(all.length).toBeGreaterThanOrEqual(2);
    for (const concept of all) {
      expect(concept).toMatchObject({
        score: null,
        lastAnsweredAt: null,
        daysSinceAnswer: null,
        dueAt: null,
        dueToday: false,
        enrolled: false,
        needsWork: false,
        state: "not_started",
      });
    }
    expect(heatmap[0]!.mastered).toBe(false);
  });

  it("reports score, days since the last answer in local days, and the learning state", async () => {
    const [scopeItem] = await db
      .select({ id: activities.id })
      .from(activities)
      .innerJoin(activityConcepts, eq(activityConcepts.activityId, activities.id))
      .where(eq(activityConcepts.conceptId, scopeId))
      .limit(1);
    await attemptOn(scopeItem!.id, at(3, 23)); // 23:00 on day 3
    await attemptOn(scopeItem!.id, at(5, 1)); // the latest: 01:00 on day 5
    await db
      .insert(conceptMastery)
      .values({ conceptId: scopeId, score: 0.62, attempts: 2 })
      .onConflictDoUpdate({ target: conceptMastery.conceptId, set: { score: 0.62, attempts: 2 } });

    const scope = (await getTopicHeatmap(seed.topicId, () => now, db))
      .flatMap((m) => m.concepts)
      .find((c) => c.conceptId === scopeId)!;
    expect(scope.score).toBeCloseTo(0.62);
    expect(scope.lastAnsweredAt?.toISOString()).toBe(at(5, 1).toISOString());
    // Day 5 to day 10: five local days, even though only 4 days 9 hours passed.
    expect(scope.daysSinceAnswer).toBe(5);
    expect(scope.state).toBe("learning");
    expect(scope.enrolled).toBe(false);
  });

  it("shows review state: in review with a due date, due today, and needs work", async () => {
    await db
      .update(conceptMastery)
      .set({ enrolledAt: at(0), dueAt: at(10, 22) })
      .where(eq(conceptMastery.conceptId, scopeId));
    await db
      .insert(conceptMastery)
      .values({
        conceptId: closureId,
        score: 0.4,
        attempts: 3,
        enrolledAt: at(0),
        dueAt: at(14),
        needsWorkSince: at(9),
      })
      .onConflictDoUpdate({
        target: conceptMastery.conceptId,
        set: { score: 0.4, attempts: 3, enrolledAt: at(0), dueAt: at(14), needsWorkSince: at(9) },
      });
    const byId = new Map(
      (await getTopicHeatmap(seed.topicId, () => now, db))
        .flatMap((m) => m.concepts)
        .map((c) => [c.conceptId, c]),
    );
    expect(byId.get(scopeId)).toMatchObject({ state: "in_review", enrolled: true, dueToday: true });
    expect(byId.get(scopeId)!.dueAt?.toISOString()).toBe(at(10, 22).toISOString());
    expect(byId.get(closureId)).toMatchObject({
      state: "needs_work",
      needsWork: true,
      dueToday: false,
    });
  });

  it("ignores answers to an assessment that is still in progress (they are sealed)", async () => {
    const [assessment] = await db
      .insert(assessments)
      .values({ moduleId: seed.module1, attemptNumber: 1, status: "in_progress", startedAt: now })
      .returning({ id: assessments.id });
    const [item] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "assessment",
        payload: {
          id: "x",
          kind: "short_answer",
          prompt: "Sealed",
          concepts: ["closure"],
        } as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 0,
        assessmentId: assessment!.id,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: item!.id, conceptId: closureId });
    await attemptOn(item!.id, at(9, 12));

    const closure = (await getTopicHeatmap(seed.topicId, () => now, db))
      .flatMap((m) => m.concepts)
      .find((c) => c.conceptId === closureId)!;
    expect(closure.lastAnsweredAt).toBeNull();

    // Once handed in, the answer counts.
    await db
      .update(assessments)
      .set({ status: "passed", submittedAt: now })
      .where(eq(assessments.id, assessment!.id));
    const after = (await getTopicHeatmap(seed.topicId, () => now, db))
      .flatMap((m) => m.concepts)
      .find((c) => c.conceptId === closureId)!;
    expect(after.lastAnsweredAt?.toISOString()).toBe(at(9, 12).toISOString());
    expect(after.daysSinceAnswer).toBe(1);
  });

  it("uses a fixed number of statements however many concepts the topic has", async () => {
    const countStatements = async () => {
      const select = vi.spyOn(db, "select");
      const execute = vi.spyOn(db, "execute");
      await getTopicHeatmap(seed.topicId, () => now, db);
      const total = select.mock.calls.length + execute.mock.calls.length;
      select.mockRestore();
      execute.mockRestore();
      return total;
    };
    const small = await countStatements();

    const extra = await db
      .insert(concepts)
      .values(
        Array.from({ length: 25 }, (_, i) => ({
          topicId: seed.topicId,
          slug: `heat-${i}`,
          name: `Heat ${i}`,
          summary: "Filler.",
          difficulty: 1,
        })),
      )
      .returning({ id: concepts.id });
    await db
      .insert(moduleConcepts)
      .values(extra.map((c) => ({ moduleId: seed.module1, conceptId: c.id })));
    const large = await countStatements();
    expect(large).toBe(small);
    expect(small).toBeLessThanOrEqual(2); // the answer subquery and the main read

    const heatmap = await getTopicHeatmap(seed.topicId, () => now, db);
    expect(heatmap.flatMap((m) => m.concepts).length).toBeGreaterThanOrEqual(27);
    await db.delete(concepts).where(
      inArray(
        concepts.id,
        extra.map((c) => c.id),
      ),
    );
    expect(module2Id).toBeTruthy();
  });
});
