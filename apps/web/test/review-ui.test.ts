import { normalizeOutputLines } from "contracts";
import { describe, expect, it } from "vitest";
import { countPrintedLines, predictLineRows, printedLines } from "@/lib/predict";
import {
  ageLabel,
  debtLine,
  dueHeadline,
  heatmapCellLabel,
  intervalLabel,
  localDaysBetween,
  minutesLabel,
  nextReviewDay,
  refresherHref,
  reviewHref,
  scoreStep,
} from "@/lib/review";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const TZ = "America/Chicago";

describe("predict helpers", () => {
  it("counts lines exactly as the contracts normaliser does", () => {
    const samples = [
      "",
      "\n\n",
      "a",
      "a\r\nb  \n\n",
      "  indented\n\tx \n",
      "one\n\nthree\n",
      "trailing   \n   \n",
    ];
    for (const typed of samples) {
      expect(printedLines(typed)).toEqual(normalizeOutputLines(typed));
      expect(countPrintedLines(typed)).toBe(normalizeOutputLines(typed).length);
    }
  });

  it("names every comparison row, so the result never relies on colour", () => {
    const rows = predictLineRows([
      { expected: "1", got: "1", match: true },
      { expected: "2", got: "3", match: false },
      { expected: "4", got: null, match: false },
      { expected: null, got: "5", match: false },
    ]);
    expect(rows.map((r) => [r.number, r.status])).toEqual([
      [1, "match"],
      [2, "differs"],
      [3, "missing"],
      [4, "extra"],
    ]);
  });
});

describe("review wording", () => {
  it("writes the home headline and never promises zero minutes", () => {
    expect(dueHeadline(6, 9.2)).toBe("6 concepts due today, about 9 minutes");
    expect(dueHeadline(1, 0.5)).toBe("1 concept due today, about 1 minute");
    expect(minutesLabel(0)).toBe("about 1 minute");
  });

  it("shows only the debt that exists", () => {
    expect(debtLine({ overdue: 2, needsWork: 1 })).toBe("2 overdue, 1 needs work");
    expect(debtLine({ overdue: 0, needsWork: 3 })).toBe("3 needs work");
    expect(debtLine({ overdue: 0, needsWork: 0 })).toBeNull();
  });

  it("counts days in the learner's timezone, not UTC", () => {
    // 23:30 local on Dec 19 is already Dec 20 in UTC; a review at 01:00 local Dec 20 is tomorrow.
    const now = new Date("2026-12-20T05:30:00Z");
    const next = new Date("2026-12-20T07:00:00Z");
    expect(localDaysBetween(now, next, TZ)).toBe(1);
    expect(localDaysBetween(now, next, "UTC")).toBe(0);
    expect(nextReviewDay(next, now, TZ)).toBe("tomorrow");
  });

  it("names the next review day by weekday within a week, by date beyond", () => {
    const now = new Date("2026-12-19T15:00:00Z"); // Saturday in Chicago
    expect(nextReviewDay(new Date("2026-12-22T15:00:00Z"), now, TZ)).toBe("Tuesday");
    expect(nextReviewDay(new Date("2027-01-06T15:00:00Z"), now, TZ)).toBe("Jan 6");
  });

  it("phrases intervals for the session summary", () => {
    expect(intervalLabel(1)).toBe("tomorrow");
    expect(intervalLabel(6)).toBe("in 6 days");
    expect(intervalLabel(61)).toBe("in about 2 months");
    expect(intervalLabel(365)).toBe("in about a year");
  });

  it("builds the review links", () => {
    expect(reviewHref()).toBe("/review");
    expect(reviewHref({ topicId: "t1" })).toBe("/review?topic=t1");
    expect(reviewHref({ topicId: "t1", sessionId: "s1" })).toBe("/review?session=s1");
    expect(refresherHref("t1", "m1")).toBe("/topics/t1/modules/m1#refresher");
  });
});

describe("heatmap", () => {
  it("bins scores on the rules the learner meets elsewhere, tolerating float noise", () => {
    expect(scoreStep(null)).toBeNull();
    expect(scoreStep(0)).toBe(1);
    expect(scoreStep(0.4999)).toBe(1);
    expect(scoreStep(0.5)).toBe(2);
    expect(scoreStep(0.7 - 1e-12)).toBe(3);
    expect(scoreStep(0.79)).toBe(3);
    expect(scoreStep(0.8)).toBe(4);
    expect(scoreStep(0.9)).toBe(5);
    expect(scoreStep(1)).toBe(5);
  });

  it("labels staleness compactly", () => {
    expect(ageLabel(null)).toBeNull();
    expect(ageLabel(0)).toBe("today");
    expect(ageLabel(12)).toBe("12d");
    expect(ageLabel(20)).toBe("2w");
    expect(ageLabel(95)).toBe("3mo");
  });

  it("gives every cell a full accessible name", () => {
    const now = new Date("2026-12-19T15:00:00Z");
    const base = { name: "Closures", enrolled: true, needsWork: false };
    expect(
      heatmapCellLabel(
        { ...base, score: 0.82, daysSinceAnswer: 12, dueAt: new Date("2026-12-22T15:00:00Z") },
        now,
        TZ,
      ),
    ).toBe("Closures, score 82%, answered 12 days ago, due in 3 days");
    expect(
      heatmapCellLabel(
        {
          ...base,
          needsWork: true,
          score: 0.4,
          daysSinceAnswer: 1,
          dueAt: new Date("2026-12-17T15:00:00Z"),
        },
        now,
        TZ,
      ),
    ).toBe("Closures, score 40%, answered yesterday, overdue by 2 days, needs work");
    expect(
      heatmapCellLabel(
        { ...base, enrolled: false, score: null, daysSinceAnswer: null, dueAt: null },
        now,
        TZ,
      ),
    ).toBe("Closures, not answered yet");
  });

  it("uses no em or en dashes in any label", () => {
    const now = new Date("2026-12-19T15:00:00Z");
    const strings = [
      dueHeadline(3, 4),
      debtLine({ overdue: 1, needsWork: 1 }) ?? "",
      intervalLabel(40),
      heatmapCellLabel(
        { name: "X", enrolled: true, needsWork: true, score: 0.5, daysSinceAnswer: 3, dueAt: now },
        now,
        TZ,
      ),
    ];
    for (const s of strings) expect(s).not.toMatch(DASHES);
  });
});
