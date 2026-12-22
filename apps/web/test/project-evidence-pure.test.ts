import { describe, expect, it } from "vitest";
import { pickConceptOffers, storyConceptScores } from "@/lib/project-evidence";

const keys = { c1: "id-1", c2: "id-2", c3: "id-3" };
const story = (id: string, required: boolean, concepts?: string[]) => ({ id, required, concepts });
const res = (story_id: string, status: "met" | "partly" | "not_yet" | "cannot_tell") => ({
  story_id,
  status,
});

describe("storyConceptScores", () => {
  it("scores met 1, partly 0.5 and not_yet 0", () => {
    const out = storyConceptScores(
      [story("s1", true, ["c1"]), story("s2", true, ["c2"]), story("s3", true, ["c3"])],
      [res("s1", "met"), res("s2", "partly"), res("s3", "not_yet")],
      keys,
    );
    expect(out).toEqual([
      { conceptId: "id-1", score: 1, stories: 1 },
      { conceptId: "id-2", score: 0.5, stories: 1 },
      { conceptId: "id-3", score: 0, stories: 1 },
    ]);
  });

  it("averages the stories of one concept", () => {
    const out = storyConceptScores(
      [story("s1", true, ["c1"]), story("s2", true, ["c1", "c2"]), story("s3", true, ["c1"])],
      [res("s1", "met"), res("s2", "partly"), res("s3", "not_yet")],
      keys,
    );
    expect(out).toEqual([
      { conceptId: "id-1", score: 0.5, stories: 3 },
      { conceptId: "id-2", score: 0.5, stories: 1 },
    ]);
  });

  it("skips Bonus, cannot_tell, untagged, unreviewed stories and unknown keys", () => {
    const out = storyConceptScores(
      [
        story("s1", false, ["c1"]),
        story("s2", true, ["c2"]),
        story("s3", true),
        story("s4", true, ["c3"]),
        story("s5", true, ["c9"]),
      ],
      [res("s1", "met"), res("s2", "cannot_tell"), res("s3", "met"), res("s5", "met")],
      keys,
    );
    expect(out).toEqual([]);
  });

  it("counts a repeated key once and orders by the key map", () => {
    const out = storyConceptScores(
      [story("s1", true, ["c3", "c3"]), story("s2", true, ["c1"])],
      [res("s1", "met"), res("s2", "not_yet")],
      keys,
    );
    expect(out.map((o) => [o.conceptId, o.stories])).toEqual([
      ["id-1", 1],
      ["id-3", 1],
    ]);
  });

  it("returns nothing without a key map", () => {
    expect(storyConceptScores([story("s1", true, ["c1"])], [res("s1", "met")], null)).toEqual([]);
  });
});

describe("pickConceptOffers", () => {
  const list = (courseNumber: number | null, n: number) => ({
    courseNumber,
    concepts: Array.from({ length: n }, (_, i) => ({
      id: `${courseNumber}-${i}`,
      name: `K${courseNumber}.${i}`,
    })),
  });

  it("keys one list in order", () => {
    const out = pickConceptOffers([list(null, 3)]);
    expect(out.map((o) => [o.key, o.id])).toEqual([
      ["c1", "null-0"],
      ["c2", "null-1"],
      ["c3", "null-2"],
    ]);
  });

  it("takes one concept per course in turn and stops at the cap", () => {
    const out = pickConceptOffers([list(1, 3), list(2, 1), list(3, 2)], 5);
    expect(out.map((o) => o.id)).toEqual(["1-0", "2-0", "3-0", "1-1", "3-1"]);
    expect(out.map((o) => o.courseNumber)).toEqual([1, 2, 3, 1, 3]);
    expect(pickConceptOffers([list(1, 60)])).toHaveLength(40);
    expect(pickConceptOffers([])).toEqual([]);
  });
});
