// getTodayPlanInput against real Postgres: a seeded topic shows up with its current module and a
// next step, then the pure plan accepts the input. Other topics in the development database are
// ignored by filtering on the fixture's id. Skipped when Postgres is down.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import { learningTopics } from "@/server/db/schema";
import { planToday } from "@/lib/today-plan";
import { getTodayPlanInput } from "@/server/services/today";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[today-service.test] Postgres is not reachable; skipping integration tests.");
}

describe.skipIf(!dbUp)("today plan input", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  const now = new Date("2025-03-12T18:00:00Z");

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Today fixture");
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pool.end();
  });

  it("lists the topic with its current module and a next step", async () => {
    const input = await getTodayPlanInput({ clock: () => now }, db);
    const topic = input.topics.find((t) => t.topicId === seed.topicId);
    expect(topic).toBeDefined();
    expect(topic!.moduleId).toBe(seed.module1);
    expect(topic!.modulePosition).toBe(1);
    expect(topic!.moduleCount).toBeGreaterThan(1);
    expect(topic!.step.href).toContain(`/topics/${seed.topicId}/modules/${seed.module1}`);
    expect(topic!.lastActiveAt).toBeInstanceOf(Date);
    expect(input.now).toEqual(now);
    expect(input.review.dueCount).toBeGreaterThanOrEqual(0);
  });

  it("still lists the fixture topic when other topics exist in other states", async () => {
    // The development database is shared: other topics (scratch ones, failed builds) come and go.
    const [odd] = await db
      .insert(learningTopics)
      .values({ title: "Neighbour fixture", depth: "skim", generationStatus: "failed" })
      .returning();
    try {
      const input = await getTodayPlanInput({ clock: () => now }, db);
      expect(input.topics.some((t) => t.topicId === seed.topicId)).toBe(true);
      expect(input.pending?.find((t) => t.topicId === odd!.id)?.status).toBe("failed");
    } finally {
      await db.delete(learningTopics).where(eq(learningTopics.id, odd!.id));
    }
  });

  it("lists a topic with no path as pending, and one without sources needs sources", async () => {
    const [bare] = await db
      .insert(learningTopics)
      .values({ title: "Pending fixture", depth: "skim" })
      .returning();
    try {
      const input = await getTodayPlanInput({ clock: () => now }, db);
      expect(input.pending?.find((t) => t.topicId === bare!.id)?.status).toBe("needs-sources");
      // A topic that has a path is never pending.
      expect(input.pending?.some((t) => t.topicId === seed.topicId)).toBe(false);
    } finally {
      await db.delete(learningTopics).where(eq(learningTopics.id, bare!.id));
    }
  });

  it("feeds planToday without error and stays within three steps", async () => {
    const plan = planToday(await getTodayPlanInput({ clock: () => now }, db));
    expect(plan.steps.length).toBeGreaterThan(0);
    expect(plan.steps.length).toBeLessThanOrEqual(3);
  });
});
