// Review item selection: priority, the reuse window, shared items, starved concepts and minutes.
import { describe, expect, it } from "vitest";
import {
  estimateMinutes,
  selectReviewItems,
  type ReviewCandidate,
  type ReviewItemKind,
} from "@/server/review/select";

const NOW = new Date("2026-12-19T15:00:00Z");
const TZ = "UTC";
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

let counter = 0;
const item = (
  kind: ReviewItemKind,
  conceptIds: string[],
  extra: Partial<ReviewCandidate> = {},
): ReviewCandidate => ({
  activityId: `a${String(++counter).padStart(3, "0")}`,
  kind,
  assessmentId: null,
  conceptIds,
  lastAnsweredAt: null,
  ...extra,
});

const select = (
  due: string[],
  candidates: ReviewCandidate[],
  overrides: { limit?: number; reuseMinDays?: number } = {},
) =>
  selectReviewItems({
    due: due.map((conceptId) => ({ conceptId })),
    candidates,
    now: NOW,
    timezone: TZ,
    reuseMinDays: overrides.reuseMinDays ?? 3,
    limit: overrides.limit ?? 10,
  });

describe("kind priority", () => {
  it("prefers predict_output, then written kinds, then multiple choice, then code challenges", () => {
    const code = item("code_challenge", ["c1"]);
    const mc = item("multiple_choice", ["c1"]);
    const written = item("explain_why", ["c1"]);
    const predictOutput = item("predict_output", ["c1"]);
    const pool = [code, mc, written, predictOutput];

    const order: string[] = [];
    let remaining = pool;
    for (let round = 0; round < 4; round += 1) {
      const picked = select(["c1"], remaining).items[0]!;
      order.push(picked.kind);
      remaining = remaining.filter((c) => c.activityId !== picked.activityId);
    }
    expect(order).toEqual(["predict_output", "explain_why", "multiple_choice", "code_challenge"]);
  });

  it("treats every written kind as one tier", () => {
    const pool = [
      item("apply", ["c1"], { lastAnsweredAt: daysAgo(9) }),
      item("short_answer", ["c1"], { lastAnsweredAt: daysAgo(20) }),
      item("predict", ["c1"], { lastAnsweredAt: daysAgo(15) }),
    ];
    // Least recently answered wins inside the tier, whatever the written kind.
    expect(select(["c1"], pool).items[0]!.kind).toBe("short_answer");
  });
});

describe("ordering within a kind", () => {
  it("takes a never-answered item before an answered one", () => {
    const answered = item("multiple_choice", ["c1"], { lastAnsweredAt: daysAgo(30) });
    const fresh = item("multiple_choice", ["c1"]);
    expect(select(["c1"], [answered, fresh]).items[0]!.activityId).toBe(fresh.activityId);
  });

  it("then the least recently answered", () => {
    const recent = item("multiple_choice", ["c1"], { lastAnsweredAt: daysAgo(5) });
    const older = item("multiple_choice", ["c1"], { lastAnsweredAt: daysAgo(40) });
    expect(select(["c1"], [recent, older]).items[0]!.activityId).toBe(older.activityId);
  });

  it("is stable when everything ties", () => {
    const a = item("multiple_choice", ["c1"]);
    const b = item("multiple_choice", ["c1"]);
    expect(select(["c1"], [b, a]).items[0]!.activityId).toBe(a.activityId);
  });
});

describe("the reuse window", () => {
  it("drops an item answered inside the window and keeps one exactly at its edge", () => {
    const tooRecent = item("multiple_choice", ["c1"], { lastAnsweredAt: daysAgo(2) });
    const atEdge = item("multiple_choice", ["c1"], { lastAnsweredAt: daysAgo(3) });
    expect(select(["c1"], [tooRecent]).items).toEqual([]);
    expect(select(["c1"], [atEdge]).items).toHaveLength(1);
  });

  it("counts local days, not 24 hour spans", () => {
    const lateLastNight = new Date("2026-12-18T23:59:00Z"); // yesterday in UTC
    const candidate = item("multiple_choice", ["c1"], { lastAnsweredAt: lateLastNight });
    expect(select(["c1"], [candidate], { reuseMinDays: 1 }).items).toHaveLength(1);
    expect(select(["c1"], [candidate], { reuseMinDays: 2 }).items).toHaveLength(0);
  });

  it("a concept whose only items are inside the window is starved", () => {
    const tooRecent = item("multiple_choice", ["c1"], { lastAnsweredAt: daysAgo(1) });
    expect(select(["c1"], [tooRecent]).starved).toEqual(["c1"]);
  });
});

describe("assessment items", () => {
  it("are never reused, even when passed in", () => {
    const assessmentItem = item("multiple_choice", ["c1"], { assessmentId: "as1" });
    const result = select(["c1"], [assessmentItem]);
    expect(result.items).toEqual([]);
    expect(result.starved).toEqual(["c1"]);
  });
});

describe("shared items", () => {
  it("one activity covering several due concepts appears once and serves them all", () => {
    const shared = item("explain_why", ["c1", "c2", "c9"]);
    const result = select(["c1", "c2"], [shared]);
    expect(result.items).toHaveLength(1);
    // Only the due concepts are reported, not c9.
    expect(result.items[0]!.conceptIds).toEqual(["c1", "c2"]);
    expect(result.starved).toEqual([]);
  });

  it("a concept already served by a shared item takes no second item", () => {
    const shared = item("explain_why", ["c1", "c2"]);
    const extra = item("multiple_choice", ["c2"]);
    const result = select(["c1", "c2"], [shared, extra]);
    expect(result.items.map((i) => i.activityId)).toEqual([shared.activityId]);
  });
});

describe("starved concepts", () => {
  it("lists concepts with no candidate at all, and still serves the others", () => {
    const only = item("multiple_choice", ["c1"]);
    const result = select(["c1", "c2", "c3"], [only]);
    expect(result.items).toHaveLength(1);
    expect(result.starved).toEqual(["c2", "c3"]);
  });

  it("ignores candidates for concepts that are not due", () => {
    const other = item("multiple_choice", ["not-due"]);
    const result = select(["c1"], [other]);
    expect(result.items).toEqual([]);
    expect(result.starved).toEqual(["c1"]);
  });

  it("the size limit defers concepts without starving them", () => {
    const pool = [
      item("multiple_choice", ["c1"]),
      item("multiple_choice", ["c2"]),
      item("multiple_choice", ["c3"]),
    ];
    const result = select(["c1", "c2", "c3"], pool, { limit: 2 });
    expect(result.items).toHaveLength(2);
    expect(result.starved).toEqual([]);
  });
});

describe("due order", () => {
  it("serves concepts in the order given (needs work first is the caller's job)", () => {
    const a = item("multiple_choice", ["c1"]);
    const b = item("multiple_choice", ["c2"]);
    const result = select(["c2", "c1"], [a, b]);
    expect(result.items.map((i) => i.conceptIds[0])).toEqual(["c2", "c1"]);
  });
});

describe("estimateMinutes", () => {
  it("adds the per-kind minutes and rounds", () => {
    expect(estimateMinutes([])).toBe(0);
    expect(estimateMinutes(["multiple_choice"])).toBe(1);
    expect(estimateMinutes(["multiple_choice", "multiple_choice", "multiple_choice"])).toBe(2);
    expect(estimateMinutes(["predict_output", "explain_why", "code_challenge"])).toBe(7);
    expect(
      estimateMinutes([
        "multiple_choice",
        "multiple_choice",
        "predict_output",
        "short_answer",
        "apply",
        "code_challenge",
        "predict",
        "explain_why",
      ]),
    ).toBe(14);
  });
});
