import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ModuleBar } from "@/components/coach/module-bar";
import { WeekChart } from "@/components/coach/week-chart";
import {
  barPercent,
  barScale,
  dayBarLabel,
  hoursLabel,
  MIN_SCALE_MINUTES,
  weekSummary,
} from "@/lib/week-chart";
import type { WeeklyStudy } from "@/server/services/study";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) => markup.replace(/<[^>]+>/g, "");

const LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
function week(minutes: number[], todayIndex = 5): WeeklyStudy {
  const days = minutes.map((m, i) => ({
    key: `2026-12-${String(14 + i).padStart(2, "0")}`,
    label: LABELS[i]!,
    isToday: i === todayIndex,
    minutes: m,
  }));
  return {
    days,
    totalMinutes: minutes.reduce((a, b) => a + b, 0),
    goalMinutes: 240,
    goalHours: 4,
    estimated: true,
  };
}

describe("week chart labels", () => {
  it("shows minutes under an hour and hours to one decimal above", () => {
    expect(hoursLabel(0)).toBe("0 min");
    expect(hoursLabel(40)).toBe("40 min");
    expect(hoursLabel(59.6)).toBe("1 h");
    expect(hoursLabel(150)).toBe("2.5 h");
    expect(hoursLabel(240)).toBe("4 h");
    expect(hoursLabel(-5)).toBe("0 min");
    expect(weekSummary(150, 4)).toBe("2.5 h of a 4 h goal");
    expect(dayBarLabel("Tuesday", 35)).toBe("Tuesday, 35 min");
    expect(dayBarLabel("Wednesday", 0)).toBe("Wednesday, no study");
  });

  it("scales bars to the busiest day, the daily goal or a one hour floor", () => {
    expect(barScale([10, 20])).toBe(MIN_SCALE_MINUTES);
    expect(barScale([10, 90])).toBe(90);
    expect(barScale([10, 20], 75)).toBe(75);
    expect(barPercent(0, 60)).toBe(0);
    expect(barPercent(1, 60)).toBe(4);
    expect(barPercent(30, 60)).toBe(50);
    expect(barPercent(120, 60)).toBe(100);
  });
});

describe("WeekChart", () => {
  it("says the numbers are estimated and reads every day aloud, today marked", () => {
    for (const tone of ["panel", "card"] as const) {
      const markup = renderToStaticMarkup(
        createElement(WeekChart, { study: week([20, 35, 0, 40, 25, 30, 0]), tone, headingId: "w" }),
      );
      const words = text(markup);
      expect(words).toContain("Estimated from your answers");
      expect(words).toContain("2.5 h of a 4 h goal");
      expect(words).toContain("Tuesday, 35 min");
      expect(words).toContain("Wednesday, no study");
      expect(words).toContain("Saturday, 30 min (today)");
      expect(markup).not.toMatch(DASHES);
    }
  });

  it("draws the goal line only on the card", () => {
    const study = week([0, 0, 0, 0, 0, 0, 0]);
    const card = renderToStaticMarkup(
      createElement(WeekChart, { study, tone: "card", headingId: "w" }),
    );
    const panel = renderToStaticMarkup(
      createElement(WeekChart, { study, tone: "panel", headingId: "w" }),
    );
    expect(card).toContain("border-dashed");
    expect(panel).not.toContain("border-dashed");
  });
});

describe("ModuleBar", () => {
  it("has one segment per module and names the progress in words", () => {
    const markup = renderToStaticMarkup(
      createElement(ModuleBar, { moduleCount: 7, masteredCount: 1, currentPosition: 2 }),
    );
    expect(markup).toContain('aria-label="1 of 7 modules mastered"');
    expect(markup.match(/<span/g)).toHaveLength(7);
    expect(markup.match(/bg-primary/g)).toHaveLength(1);
    expect(markup.match(/bg-teal-mid/g)).toHaveLength(1);
  });

  it("renders nothing without modules", () => {
    expect(
      renderToStaticMarkup(
        createElement(ModuleBar, { moduleCount: 0, masteredCount: 0, currentPosition: null }),
      ),
    ).toBe("");
  });
});
