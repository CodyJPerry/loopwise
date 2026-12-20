import { describe, expect, it } from "vitest";
import { getConfig } from "@/config";

const env = (over: Record<string, string>) => ({ ...over }) as NodeJS.ProcessEnv;

describe("mastery gate configuration", () => {
  it("defaults to the documented rules", () => {
    const c = getConfig(env({}));
    expect(c.mastery).toEqual({ scoreThreshold: 0.8, minDays: 2, requireWritten: true });
    expect(c.assessment).toEqual({ passMean: 0.8, conceptFloor: 0.6, retakeCooldownHours: 24 });
    expect(
      Intl.DateTimeFormat(undefined, { timeZone: c.timezone }).resolvedOptions().timeZone,
    ).toBeTruthy();
  });

  it("reads overrides and parses booleans explicitly", () => {
    const c = getConfig(
      env({
        MASTERY_SCORE_THRESHOLD: "0.7",
        MASTERY_MIN_DAYS: "3",
        MASTERY_REQUIRE_WRITTEN: "false",
        ASSESSMENT_PASS_MEAN: "0.75",
        ASSESSMENT_PASS_CONCEPT_FLOOR: "0.5",
        ASSESSMENT_RETAKE_COOLDOWN_HOURS: "0",
        LOOPWISE_TIMEZONE: "Asia/Tokyo",
      }),
    );
    expect(c.mastery).toEqual({ scoreThreshold: 0.7, minDays: 3, requireWritten: false });
    expect(c.assessment).toEqual({ passMean: 0.75, conceptFloor: 0.5, retakeCooldownHours: 0 });
    expect(c.timezone).toBe("Asia/Tokyo");
  });

  it("treats blank values as unset", () => {
    expect(getConfig(env({ LOOPWISE_TIMEZONE: "", MASTERY_MIN_DAYS: "" })).mastery.minDays).toBe(2);
  });

  it.each([
    ["MASTERY_SCORE_THRESHOLD", "1.5"],
    ["MASTERY_MIN_DAYS", "0"],
    ["MASTERY_REQUIRE_WRITTEN", "maybe"],
    ["ASSESSMENT_PASS_CONCEPT_FLOOR", "-0.1"],
    ["ASSESSMENT_RETAKE_COOLDOWN_HOURS", "-1"],
    ["LOOPWISE_TIMEZONE", "Mars/Olympus"],
  ])("rejects %s=%s", (key, value) => {
    expect(() => getConfig(env({ [key]: value }))).toThrow(/Invalid environment configuration/);
  });
});

describe("review configuration", () => {
  it("defaults to the documented values", () => {
    const c = getConfig(env({}));
    expect(c.review).toEqual({ sessionSize: 10, dailyLimit: 30, reuseMinDays: 3, lapseMisses: 2 });
    expect(c.fsrs).toEqual({ requestRetention: 0.9, maximumIntervalDays: 365 });
  });

  it("reads overrides", () => {
    const c = getConfig(
      env({
        REVIEW_SESSION_SIZE: "5",
        REVIEW_DAILY_LIMIT: "12",
        REVIEW_REUSE_MIN_DAYS: "0",
        REVIEW_LAPSE_MISSES: "3",
        FSRS_REQUEST_RETENTION: "0.85",
        FSRS_MAXIMUM_INTERVAL_DAYS: "90",
      }),
    );
    expect(c.review).toEqual({ sessionSize: 5, dailyLimit: 12, reuseMinDays: 0, lapseMisses: 3 });
    expect(c.fsrs).toEqual({ requestRetention: 0.85, maximumIntervalDays: 90 });
  });

  it("rejects out-of-range values with a readable error", () => {
    expect(() => getConfig(env({ FSRS_REQUEST_RETENTION: "1" }))).toThrow(/FSRS_REQUEST_RETENTION/);
    expect(() => getConfig(env({ REVIEW_LAPSE_MISSES: "0" }))).toThrow(/REVIEW_LAPSE_MISSES/);
    expect(() => getConfig(env({ REVIEW_SESSION_SIZE: "0" }))).toThrow(/REVIEW_SESSION_SIZE/);
  });
});

describe("study configuration", () => {
  it("defaults to a 3 hour goal, a 10 minute gap and a 2 minute lead-in", () => {
    expect(getConfig(env({})).study).toEqual({
      weeklyGoalHours: 3,
      gapMinutes: 10,
      leadInMinutes: 2,
    });
  });

  it("reads overrides and rejects nonsense", () => {
    const c = getConfig(
      env({ STUDY_WEEKLY_GOAL_HOURS: "4.5", STUDY_GAP_MINUTES: "15", STUDY_LEAD_IN_MINUTES: "0" }),
    );
    expect(c.study).toEqual({ weeklyGoalHours: 4.5, gapMinutes: 15, leadInMinutes: 0 });
    expect(() => getConfig(env({ STUDY_WEEKLY_GOAL_HOURS: "0" }))).toThrow(
      /STUDY_WEEKLY_GOAL_HOURS/,
    );
    expect(() => getConfig(env({ STUDY_GAP_MINUTES: "-5" }))).toThrow(/STUDY_GAP_MINUTES/);
  });
});
