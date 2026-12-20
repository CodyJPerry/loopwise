// The FSRS wrapper: rating bands, schedule growth, lapses, the interval cap, and "due today" across
// time zones. Pure functions with an explicit `now`, so no database and no clock.
import { describe, expect, it } from "vitest";
import {
  enrollConcept,
  isDueToday,
  localDaysBetween,
  ratingFromScore,
  scheduleReview,
  startOfNextLocalDay,
  type ScheduleResult,
  type ScheduleState,
} from "@/server/review/schedule";

const PARAMS = { requestRetention: 0.9, maximumIntervalDays: 365 };
const DAY = 86_400_000;
const T0 = new Date("2026-03-02T15:00:00Z");

const asState = (result: ScheduleResult, lastReviewedAt: Date): ScheduleState => ({
  ...result,
  lastReviewedAt,
});
const daysBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / DAY;

describe("ratingFromScore", () => {
  it.each([
    [0, "again"],
    [0.4999, "again"],
    [0.5, "hard"],
    [0.6999, "hard"],
    [0.7, "good"],
    [0.8999, "good"],
    [0.9, "easy"],
    [1, "easy"],
  ] as const)("%s is %s", (score, rating) => {
    expect(ratingFromScore(score)).toBe(rating);
  });

  it("tolerates float error on a band edge (a float4 cast turns 0.7 into 0.699999988)", () => {
    expect(ratingFromScore(Math.fround(0.7))).toBe("good");
    expect(ratingFromScore(Math.fround(0.9))).toBe("easy");
    expect(ratingFromScore(Math.fround(0.5))).toBe("hard");
  });
});

describe("enrollConcept and scheduleReview", () => {
  it("enrolling with a good score schedules at least a day out in the review state", async () => {
    const first = await enrollConcept(0.85, T0, PARAMS);
    expect(first.fsrsState).toBe(2);
    expect(first.reps).toBe(1);
    expect(first.lapses).toBe(0);
    expect(first.stability).toBeGreaterThan(0);
    expect(first.difficulty).toBeGreaterThan(0);
    expect(daysBetween(T0, first.dueAt)).toBeGreaterThanOrEqual(1);
  });

  it("a better enrollment score schedules later than a worse one", async () => {
    const easy = await enrollConcept(0.95, T0, PARAMS);
    const hard = await enrollConcept(0.55, T0, PARAMS);
    expect(easy.dueAt.getTime()).toBeGreaterThan(hard.dueAt.getTime());
  });

  it("successive Good reviews grow the interval", async () => {
    let state = asState(await enrollConcept(0.8, T0, PARAMS), T0);
    let previousDays = daysBetween(T0, state.dueAt);
    for (let round = 0; round < 4; round += 1) {
      const reviewedAt = state.dueAt;
      const next = await scheduleReview(state, 0.8, reviewedAt, PARAMS);
      const days = daysBetween(reviewedAt, next.dueAt);
      expect(days).toBeGreaterThan(previousDays);
      expect(next.reps).toBe(state.reps + 1);
      previousDays = days;
      state = asState(next, reviewedAt);
    }
  });

  it("Again after a successful review counts a lapse and comes back within a day or two", async () => {
    const enrolled = asState(await enrollConcept(0.8, T0, PARAMS), T0);
    const reviewed = await scheduleReview(enrolled, 0.8, enrolled.dueAt, PARAMS);
    const state = asState(reviewed, enrolled.dueAt);
    const missed = await scheduleReview(state, 0.2, state.dueAt, PARAMS);
    expect(missed.lapses).toBe(state.lapses + 1);
    expect(missed.stability).toBeLessThan(state.stability);
    expect(daysBetween(state.dueAt, missed.dueAt)).toBeLessThanOrEqual(2);
    expect(daysBetween(state.dueAt, missed.dueAt)).toBeGreaterThanOrEqual(1);
  });

  it("never schedules past the maximum interval", async () => {
    const params = { requestRetention: 0.9, maximumIntervalDays: 5 };
    let state = asState(await enrollConcept(1, T0, params), T0);
    for (let round = 0; round < 6; round += 1) {
      const reviewedAt = state.dueAt;
      const next = await scheduleReview(state, 1, reviewedAt, params);
      expect(daysBetween(reviewedAt, next.dueAt)).toBeLessThanOrEqual(5);
      state = asState(next, reviewedAt);
    }
    expect(daysBetween(state.dueAt, new Date(state.dueAt.getTime() + 5 * DAY))).toBe(5);
  });

  it("a higher retention target schedules sooner", async () => {
    const relaxed = await enrollConcept(0.8, T0, {
      requestRetention: 0.8,
      maximumIntervalDays: 365,
    });
    const strict = await enrollConcept(0.8, T0, {
      requestRetention: 0.95,
      maximumIntervalDays: 365,
    });
    expect(strict.dueAt.getTime()).toBeLessThanOrEqual(relaxed.dueAt.getTime());
  });

  it("is deterministic (no fuzz)", async () => {
    const a = await enrollConcept(0.8, T0, PARAMS);
    const b = await enrollConcept(0.8, T0, PARAMS);
    expect(a).toEqual(b);
  });
});

describe("due today across a time zone", () => {
  const NOW = new Date("2026-12-19T15:00:00Z"); // 10:00 in New York, 15:00 in London

  it("the end of the local day is that zone's midnight", () => {
    expect(startOfNextLocalDay(NOW, "America/New_York").toISOString()).toBe(
      "2026-12-20T05:00:00.000Z",
    );
    expect(startOfNextLocalDay(NOW, "Europe/London").toISOString()).toBe(
      "2026-12-20T00:00:00.000Z",
    );
    expect(startOfNextLocalDay(NOW, "Asia/Tokyo").toISOString()).toBe("2026-12-20T15:00:00.000Z");
  });

  it("the same due instant is due today in one zone and not in another", () => {
    const due = new Date("2026-12-20T03:00:00Z");
    expect(isDueToday(due, NOW, "America/New_York")).toBe(true);
    expect(isDueToday(due, NOW, "Europe/London")).toBe(false);
  });

  it("an evening due date shows in the morning", () => {
    const morning = new Date("2026-12-19T13:00:00Z"); // 08:00 New York
    const evening = new Date("2026-12-20T00:30:00Z"); // 19:30 New York, same local day
    expect(isDueToday(evening, morning, "America/New_York")).toBe(true);
  });

  it("the boundary is exact: the last millisecond is today, midnight is tomorrow", () => {
    const end = startOfNextLocalDay(NOW, "America/New_York");
    expect(isDueToday(new Date(end.getTime() - 1), NOW, "America/New_York")).toBe(true);
    expect(isDueToday(end, NOW, "America/New_York")).toBe(false);
  });

  it("overdue is due today", () => {
    expect(isDueToday(new Date("2026-11-01T00:00:00Z"), NOW, "America/New_York")).toBe(true);
  });

  it("a 23 hour spring-forward day ends at the right instant", () => {
    const springDay = new Date("2026-03-08T12:00:00Z"); // 08:00 EDT, clocks went forward at 02:00
    expect(startOfNextLocalDay(springDay, "America/New_York").toISOString()).toBe(
      "2026-03-09T04:00:00.000Z",
    );
  });

  it("a 25 hour fall-back day ends at the right instant", () => {
    const fallDay = new Date("2026-11-01T12:00:00Z"); // 07:00 EST, clocks went back at 02:00
    expect(startOfNextLocalDay(fallDay, "America/New_York").toISOString()).toBe(
      "2026-11-02T05:00:00.000Z",
    );
  });
});

describe("localDaysBetween", () => {
  it("counts local calendar days, not 24 hour spans", () => {
    const lateNight = new Date("2026-12-19T04:30:00Z"); // 23:30 on the 18th in New York
    const nextMorning = new Date("2026-12-19T14:00:00Z"); // 09:00 on the 19th
    expect(localDaysBetween(lateNight, nextMorning, "America/New_York")).toBe(1);
    expect(localDaysBetween(lateNight, nextMorning, "UTC")).toBe(0);
  });

  it("is zero on the same day and negative backwards", () => {
    const a = new Date("2026-12-19T01:00:00Z");
    const b = new Date("2026-12-19T22:00:00Z");
    expect(localDaysBetween(a, b, "UTC")).toBe(0);
    expect(localDaysBetween(new Date("2026-12-21T00:00:00Z"), a, "UTC")).toBe(-2);
  });
});
