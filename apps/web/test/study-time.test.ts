import { describe, expect, it, vi } from "vitest";
import { localDayKey, studyMinutes, studyMinutesByDay, weekDays } from "@/lib/study-time";

// Day maths must not depend on the machine: pin the zone before anything reads the config.
vi.hoisted(() => {
  process.env.LOOPWISE_TIMEZONE = "UTC";
});

const opts = { gapMinutes: 10, leadInMinutes: 2 };
const t = (iso: string) => new Date(`${iso}Z`);

describe("studyMinutes", () => {
  it("is zero with no answers", () => {
    expect(studyMinutes([], opts)).toBe(0);
  });

  it("counts one answer as the lead-in", () => {
    expect(studyMinutes([t("2025-03-12T09:00:00")], opts)).toBe(2);
  });

  it("adds each gap inside a sitting to the lead-in", () => {
    const answers = [t("2025-03-12T09:00:00"), t("2025-03-12T09:03:00"), t("2025-03-12T09:06:00")];
    expect(studyMinutes(answers, opts)).toBe(2 + 3 + 3);
  });

  it("keeps a gap of exactly the limit in the sitting and splits past it", () => {
    expect(studyMinutes([t("2025-03-12T09:00:00"), t("2025-03-12T09:10:00")], opts)).toBe(12);
    expect(studyMinutes([t("2025-03-12T09:00:00"), t("2025-03-12T09:11:00")], opts)).toBe(4);
  });

  it("starts a new sitting after a long gap, each with its own lead-in", () => {
    const answers = [
      t("2025-03-12T09:00:00"),
      t("2025-03-12T09:04:00"),
      t("2025-03-12T14:00:00"),
      t("2025-03-12T14:02:00"),
    ];
    expect(studyMinutes(answers, opts)).toBe(2 + 4 + 2 + 2);
  });

  it("does not depend on input order and counts simultaneous answers once over", () => {
    const answers = [t("2025-03-12T09:06:00"), t("2025-03-12T09:00:00"), t("2025-03-12T09:06:00")];
    expect(studyMinutes(answers, opts)).toBe(2 + 6 + 0);
  });

  it("honours custom options", () => {
    const answers = [t("2025-03-12T09:00:00"), t("2025-03-12T09:20:00")];
    expect(studyMinutes(answers, { gapMinutes: 30, leadInMinutes: 0 })).toBe(20);
  });
});

describe("studyMinutesByDay", () => {
  it("splits a sitting that crosses local midnight by the answer that ended each gap", () => {
    const answers = [t("2025-03-12T23:55:00"), t("2025-03-13T00:03:00"), t("2025-03-13T00:06:00")];
    const byDay = studyMinutesByDay(answers, opts, "UTC");
    expect(byDay.get("2025-03-12")).toBe(2);
    expect(byDay.get("2025-03-13")).toBe(8 + 3);
  });

  it("uses the learner's zone for midnight", () => {
    // 15:30Z is 00:30 the next day in Tokyo (UTC+9, no DST).
    const answers = [t("2025-03-12T15:20:00"), t("2025-03-12T15:30:00")];
    const tokyo = studyMinutesByDay(answers, opts, "Asia/Tokyo");
    expect(tokyo.get("2025-03-13")).toBe(2 + 10);
    expect(studyMinutesByDay(answers, opts, "UTC").get("2025-03-12")).toBe(12);
  });

  it("keeps separate days separate", () => {
    const answers = [t("2025-03-12T09:00:00"), t("2025-03-13T09:00:00")];
    const byDay = studyMinutesByDay(answers, opts, "UTC");
    expect([...byDay.entries()]).toEqual([
      ["2025-03-12", 2],
      ["2025-03-13", 2],
    ]);
  });
});

describe("weekDays", () => {
  it("lists Monday to Sunday around a midweek day and marks today", () => {
    const days = weekDays(t("2025-03-12T09:00:00"), "UTC");
    expect(days.map((d) => d.key)).toEqual([
      "2025-03-10",
      "2025-03-11",
      "2025-03-12",
      "2025-03-13",
      "2025-03-14",
      "2025-03-15",
      "2025-03-16",
    ]);
    expect(days.map((d) => d.label)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(days.filter((d) => d.isToday).map((d) => d.label)).toEqual(["Wed"]);
  });

  it("puts Sunday at the end of its own week and Monday at the start of the next", () => {
    expect(weekDays(t("2025-03-16T23:00:00"), "UTC")[0]!.key).toBe("2025-03-10");
    expect(weekDays(t("2025-03-17T00:00:00"), "UTC")[0]!.key).toBe("2025-03-17");
  });

  it("follows the learner's zone and crosses month ends", () => {
    // Sunday 20:00Z is already Monday 05:00 in Tokyo.
    expect(weekDays(t("2025-03-09T20:00:00"), "Asia/Tokyo")[0]!.key).toBe("2025-03-10");
    expect(weekDays(t("2025-04-02T12:00:00"), "UTC").map((d) => d.key)[0]).toBe("2025-03-31");
  });
});

describe("localDayKey", () => {
  it("formats the local calendar date", () => {
    expect(localDayKey(t("2025-03-12T23:30:00"), "UTC")).toBe("2025-03-12");
    expect(localDayKey(t("2025-03-12T23:30:00"), "Asia/Tokyo")).toBe("2025-03-13");
  });
});
