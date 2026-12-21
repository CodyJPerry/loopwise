// getTodayPlanInput against real Postgres: a seeded topic shows up with its current module and a
// next step, then the pure plan accepts the input. Other topics in the development database are
// ignored by filtering on the fixture's id. Skipped when Postgres is down.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const programsFailing = vi.hoisted(() => ({ on: false }));
vi.mock("@/server/services/programs", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/services/programs")>();
  return {
    ...original,
    getProgramsForToday: async () => {
      if (programsFailing.on) throw new Error("programs are down");
      return original.getProgramsForToday();
    },
  };
});
import { db, pool } from "@/server/db/client";
import { learningTopics, programCourses, programs } from "@/server/db/schema";
import { lessonMinutes } from "@/lib/lesson-minutes";
import { planToday } from "@/lib/today-plan";
import { createProgram, getProgram } from "@/server/services/programs";
import { getTodayPlanInput } from "@/server/services/today";
import { FIXTURE_LESSON_PAYLOAD, insertLessons } from "./helpers/lessons";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

const FIXTURE_LESSON_MINUTES = lessonMinutes(FIXTURE_LESSON_PAYLOAD);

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

  it("offers the first ready course and labels a course topic with its program", async () => {
    const tag = crypto.randomUUID().slice(0, 8);
    const { programId } = await createProgram({
      title: `Today program ${tag}`,
      subject: `today${tag}`,
      depth: "working",
      courses: [{ title: `First ${tag}` }, { title: `Second ${tag}` }],
    });
    try {
      const before = await getTodayPlanInput({ clock: () => now }, db);
      expect(before.startableCourses?.filter((c) => c.programId === programId)).toEqual([
        {
          programId,
          programTitle: `Today program ${tag}`,
          courseId: expect.any(String),
          position: 1,
          courseCount: 2,
          title: `First ${tag}`,
        },
      ]);

      // Link the fixture topic as course 1: it is no longer startable and carries its program.
      const course = (await getProgram(programId)).courses[0]!;
      await db
        .update(programCourses)
        .set({ topicId: seed.topicId })
        .where(eq(programCourses.id, course.id));
      const after = await getTodayPlanInput({ clock: () => now }, db);
      expect(after.startableCourses?.some((c) => c.programId === programId)).toBe(false);
      const topic = after.topics.find((t) => t.topicId === seed.topicId);
      expect(topic?.program).toEqual({
        title: `Today program ${tag}`,
        position: 1,
        count: 2,
      });
      const plan = planToday(after);
      expect(plan.steps.filter((s) => s.kind !== "watch-lesson").length).toBeLessThanOrEqual(3);
    } finally {
      await db.delete(programs).where(eq(programs.id, programId));
    }
  });

  it("shows the first unread lesson as the topic's next step, with its minutes", async () => {
    const fresh = await seedTopicWithQuiz(db, "Today lessons fixture", { lessons: false });
    try {
      await insertLessons(db, fresh.module1, { count: 2, read: false });
      const input = await getTodayPlanInput({ clock: () => now }, db);
      const topic = input.topics.find((t) => t.topicId === fresh.topicId);
      expect(topic?.step).toMatchObject({
        kind: "read",
        status: "Lesson 1 of 2: Fixture lesson 1",
        action: "Read lesson",
        href: `/topics/${fresh.topicId}/modules/${fresh.module1}/lessons/1`,
        lesson: {
          position: 1,
          title: "Fixture lesson 1",
          count: 2,
          minutes: FIXTURE_LESSON_MINUTES,
        },
      });
      const plan = planToday({
        ...input,
        topics: input.topics.filter((t) => t.topicId === fresh.topicId),
      });
      // The shared database may hold other fixtures' due reviews, so find this topic's step.
      const step = plan.steps.find((s) => s.href?.startsWith(`/topics/${fresh.topicId}/`));
      expect(step).toMatchObject({
        title: "Read Lesson 1: Fixture lesson 1",
        minutes: FIXTURE_LESSON_MINUTES,
      });
    } finally {
      await db.delete(learningTopics).where(eq(learningTopics.id, fresh.topicId));
    }
  });

  it("plans without programs when reading them fails", async () => {
    programsFailing.on = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const input = await getTodayPlanInput({ clock: () => now }, db);
      expect(input.startableCourses).toEqual([]);
      expect(input.topics.some((t) => t.topicId === seed.topicId)).toBe(true);
      expect(input.topics.every((t) => t.program === undefined)).toBe(true);
      expect(spy).toHaveBeenCalledWith("[today] skipped programs:", expect.any(Error));
      expect(planToday(input).steps.length).toBeGreaterThan(0);
    } finally {
      programsFailing.on = false;
      spy.mockRestore();
    }
  });

  it("feeds planToday without error and stays within three steps", async () => {
    const plan = planToday(await getTodayPlanInput({ clock: () => now }, db));
    expect(plan.steps.length).toBeGreaterThan(0);
    expect(plan.steps.filter((s) => s.kind !== "watch-lesson").length).toBeLessThanOrEqual(3);
  });
});
