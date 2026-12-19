// Behavior of computeMastery (neutral prior for a first attempt, then an EMA) and its clamp.
import { describe, expect, it } from "vitest";
import { computeMastery } from "@/server/mastery/compute";
import { sanitizeMastery } from "@/server/services/mastery";

describe("computeMastery", () => {
  const run = (scores: number[]) =>
    scores.reduce<{ score: number; attempts: number } | null>(
      (prev, s) => ({ score: computeMastery(prev, s), attempts: (prev?.attempts ?? 0) + 1 }),
      null,
    )!.score;

  it("first attempt with no history moves part of the way from a neutral 0.5", () => {
    expect(computeMastery(null, 1)).toBeCloseTo(0.8);
    expect(computeMastery(null, 0)).toBeCloseTo(0.2);
    expect(computeMastery(null, 0.5)).toBeCloseTo(0.5);
  });

  it("a strong answer after several weak ones raises the score but does not jump to 1", () => {
    const weak = run([0, 0, 0]);
    const after = computeMastery({ score: weak, attempts: 3 }, 1);
    expect(after).toBeGreaterThan(weak);
    expect(after).toBeLessThan(0.6);
  });

  it("a weak answer after several strong ones lowers the score but does not drop to 0", () => {
    const strong = run([1, 1, 1]);
    const after = computeMastery({ score: strong, attempts: 3 }, 0);
    expect(after).toBeLessThan(strong);
    expect(after).toBeGreaterThan(0.4);
  });

  it("recent attempts weigh more than old ones", () => {
    expect(run([0, 1])).toBeGreaterThan(run([1, 0]));
  });

  it("the result always stays within 0..1, for any previous score and attempt score", () => {
    for (const prev of [null, -1, 0, 0.3, 1, 2]) {
      for (const s of [-0.5, 0, 0.4, 1, 1.5]) {
        const r = computeMastery(prev === null ? null : { score: prev, attempts: 2 }, s);
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThanOrEqual(1);
      }
    }
  });

  it("repeated perfect answers approach 1", () => {
    expect(run([1, 1, 1, 1, 1, 1, 1, 1])).toBeGreaterThan(0.99);
    expect(run([1, 1, 1, 1, 1, 1, 1, 1])).toBeLessThan(1);
  });
});

describe("sanitizeMastery", () => {
  it("clamps to 0..1 and falls back to the attempt score for non-numbers", () => {
    expect(sanitizeMastery(1.4, 0.5)).toBe(1);
    expect(sanitizeMastery(-0.2, 0.5)).toBe(0);
    expect(sanitizeMastery(Number.NaN, 0.5)).toBe(0.5);
    expect(sanitizeMastery(0.42, 0.9)).toBe(0.42);
  });
});
