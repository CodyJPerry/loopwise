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
