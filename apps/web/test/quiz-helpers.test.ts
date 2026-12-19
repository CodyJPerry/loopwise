import { describe, expect, it } from "vitest";
import { firstUnanswered, scoreBand, summarizeByConcept } from "@/lib/quiz";
import type { AttemptResult } from "@/server/services/attempts";

const result = (score: number) => ({ score }) as AttemptResult;
const items = [
  { activityId: "a", conceptNames: [{ slug: "scope", name: "Scope" }] },
  {
    activityId: "b",
    conceptNames: [
      { slug: "scope", name: "Scope" },
      { slug: "closure", name: "Closure" },
    ],
  },
  { activityId: "c", conceptNames: [{ slug: "hoisting", name: "Hoisting" }] },
];

describe("summarizeByConcept", () => {
  it("averages the latest score per question, weakest first, unanswered last", () => {
    const results = new Map([
      ["a", [result(0.2), result(1)]], // retried: only the latest (1) counts
      ["b", [result(0.4)]],
    ]);
    expect(summarizeByConcept(items, results)).toEqual([
      { slug: "closure", name: "Closure", score: 0.4, answered: 1, total: 1 },
      { slug: "scope", name: "Scope", score: 0.7, answered: 2, total: 2 },
      { slug: "hoisting", name: "Hoisting", score: null, answered: 0, total: 1 },
    ]);
  });
});

describe("firstUnanswered", () => {
  it("finds the first question with no attempt, or null when all are answered", () => {
    expect(firstUnanswered(items, new Map([["a", [result(1)]]]))).toBe(1);
    expect(
      firstUnanswered(items, new Map(items.map((i) => [i.activityId, [result(1)]]))),
    ).toBeNull();
  });
});

describe("scoreBand", () => {
  it("passes at the mastery threshold", () => {
    expect(scoreBand(0.7).label).toBe("Mostly there");
    expect(scoreBand(0.69).label).toBe("Partly");
    expect(scoreBand(1).label).toBe("Solid");
    expect(scoreBand(0).label).toBe("Not Yet");
  });
});
