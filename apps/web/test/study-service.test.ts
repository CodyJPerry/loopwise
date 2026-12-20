// Weekly study time against real Postgres: answer timestamps in, minutes per local day out. The
// clock sits in March 2025 so no real attempt in the development database can fall in its window.
// Skipped when Postgres is down.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool } from "@/server/db/client";
import { activities, attempts, learningTopics } from "@/server/db/schema";
import { getWeeklyStudy } from "@/server/services/study";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

vi.hoisted(() => {
  process.env.LOOPWISE_TIMEZONE = "UTC";
});

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[study-service.test] Postgres is not reachable; skipping integration tests.");
}

const at = (iso: string) => new Date(`${iso}Z`);
// Wednesday 12 March 2025; the week runs Monday 10 to Sunday 16.
const now = at("2025-03-12T18:00:00");

describe.skipIf(!dbUp)("weekly study time", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let activityId: string;

  const answerAt = (iso: string) =>
    db
      .insert(attempts)
      .values({
        activityId,
        response: { text: "x" },
        score: 0.9,
        feedback: {},
        createdAt: at(iso),
      });

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Study time fixture");
    const [activity] = await db
      .select({ id: activities.id })
      .from(activities)
      .where(eq(activities.moduleId, seed.module1))
      .limit(1);
    activityId = activity!.id;
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pool.end();
  });

  it("is an empty week before any answer", async () => {
    const week = await getWeeklyStudy({ clock: () => now }, db);
    expect(week.days.map((d) => d.label)).toEqual([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
      "Sun",
    ]);
    expect(week.days.every((d) => d.minutes === 0)).toBe(true);
    expect(week.totalMinutes).toBe(0);
    expect(week.goalMinutes).toBe(180);
    expect(week.goalHours).toBe(3);
    expect(week.estimated).toBe(true);
    expect(week.days.find((d) => d.isToday)?.label).toBe("Wed");
  });

  it("estimates minutes per local day, splitting at midnight, and ignores other weeks", async () => {
    // Sunday of the previous week: outside the shown week.
    await answerAt("2025-03-09T10:00:00");
    // Monday: one answer, the 2 minute lead-in.
    await answerAt("2025-03-10T09:00:00");
    // Tuesday night into Wednesday: a 8 minute gap across midnight.
    await answerAt("2025-03-11T23:55:00");
    await answerAt("2025-03-12T00:03:00");
    // Wednesday afternoon: a second sitting of 2 + 4.
    await answerAt("2025-03-12T14:00:00");
    await answerAt("2025-03-12T14:04:00");

    const week = await getWeeklyStudy({ clock: () => now }, db);
    const minutes = Object.fromEntries(week.days.map((d) => [d.label, d.minutes]));
    expect(minutes).toEqual({ Mon: 2, Tue: 2, Wed: 8 + 2 + 4, Thu: 0, Fri: 0, Sat: 0, Sun: 0 });
    expect(week.totalMinutes).toBe(2 + 2 + 14);
  });
});
