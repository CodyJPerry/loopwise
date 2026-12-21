// Pure semantic checks for the mastery-gate stages: already-seen prompts, assessment counts by
// depth, and targeted-practice coverage.
import type { Quiz, QuizItem } from "contracts";
import { describe, expect, it } from "vitest";
import {
  assessmentCountRange,
  assessmentItemCount,
  checkAssessmentCount,
  checkNotSeen,
  checkTargetedCodeItem,
  checkTargetedPractice,
  promptSimilarity,
} from "@/server/generation/module-checks";
import { formatSeenPrompts } from "@/server/generation/module-context";

const item = (id: string, prompt: string, overrides: Partial<QuizItem> = {}): QuizItem => ({
  id,
  kind: "short_answer",
  prompt,
  concepts: ["closure"],
  anchors: [{ chunk_id: "c1", label: "#closure" }],
  answer: "An answer.",
  rubric: { full: "f", partial: "p", wrong: "w" },
  ...overrides,
});

const quiz = (items: QuizItem[]): Quiz => ({ module: 1, items });

describe("checkNotSeen", () => {
  const seen = ["What does a closure keep from its surrounding scope?"];

  it("flags an exact repeat, ignoring case and punctuation", () => {
    const errors = checkNotSeen(
      [item("a1", "what does a CLOSURE keep from its surrounding scope")],
      seen,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/a1.*already-seen/);
  });

  it("flags a light rewording with a high word overlap", () => {
    const reworded = "What does a closure keep from its outer surrounding scope?";
    expect(promptSimilarity(reworded, seen[0]!)).toBeGreaterThanOrEqual(0.8);
    expect(checkNotSeen([item("a1", reworded)], seen)).toHaveLength(1);
  });

  it("passes a new angle on the same idea", () => {
    const fresh =
      "A counter function is returned from makeCounter and called three times. Explain why the count persists between calls.";
    expect(checkNotSeen([item("a1", fresh)], seen)).toEqual([]);
  });

  it("only counts exact matches for very short prompts", () => {
    expect(
      checkNotSeen([item("a1", "Define scope briefly.")], ["Define closure briefly."]),
    ).toEqual([]);
  });

  it("flags two items in the same set that ask the same thing", () => {
    const errors = checkNotSeen(
      [
        item("a1", "Explain why a closure sees later changes"),
        item("a2", "Explain why a closure sees later changes!"),
      ],
      [],
    );
    expect(errors).toEqual([expect.stringMatching(/'a1' and 'a2'/)]);
  });
});

describe("assessment counts", () => {
  it("scales with depth and concept count", () => {
    expect(assessmentItemCount("skim", 2)).toBe(4); // floor of 4
    expect(assessmentItemCount("skim", 6)).toBe(6);
    expect(assessmentItemCount("learn", 3)).toBe(6);
    expect(assessmentItemCount("master", 3)).toBe(9);
    expect(assessmentCountRange("learn", 3)).toEqual({ min: 6, max: 9 });
    expect(assessmentCountRange("skim", 2)).toEqual({ min: 4, max: 6 });
  });

  it("rejects too few and too many items", () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => item(`a${i}`, `Prompt ${i}`));
    expect(checkAssessmentCount(quiz(items(3)), "skim", 2)).toHaveLength(1);
    expect(checkAssessmentCount(quiz(items(4)), "skim", 2)).toEqual([]);
    expect(checkAssessmentCount(quiz(items(6)), "skim", 2)).toEqual([]);
    expect(checkAssessmentCount(quiz(items(7)), "skim", 2)[0]).toMatch(
      /needs 4 items \(at most 6\)/,
    );
  });
});

describe("checkTargetedPractice", () => {
  it("requires three items and an explain_why per target", () => {
    const set = quiz([
      item("p1", "One", { kind: "explain_why" }),
      item("p2", "Two"),
      item("p3", "Three", { concepts: ["closure", "lexical-scope"] }),
      item("p4", "Four", { concepts: ["lexical-scope"] }),
    ]);
    expect(checkTargetedPractice(set, ["closure"])).toEqual([]);
    expect(checkTargetedPractice(set, ["closure", "lexical-scope"])).toEqual([
      "target concept 'lexical-scope' has 2 items; it needs at least 3",
      "target concept 'lexical-scope' needs at least one explain_why item",
    ]);
  });
});

describe("checkTargetedCodeItem", () => {
  const withKinds = (...kinds: string[]) =>
    quiz(kinds.map((kind, i) => item(`p${i + 1}`, `Prompt ${i + 1}`, { kind: kind as never })));

  it("accepts a 3-item set with one predict_output or one code_challenge", () => {
    expect(
      checkTargetedCodeItem(
        withKinds("explain_why", "multiple_choice", "predict_output"),
        "javascript",
      ),
    ).toEqual([]);
    expect(
      checkTargetedCodeItem(
        withKinds("explain_why", "multiple_choice", "code_challenge"),
        "javascript",
      ),
    ).toEqual([]);
  });

  it("rejects a code topic set with neither kind, and ignores non-code topics", () => {
    const set = withKinds("explain_why", "multiple_choice", "apply");
    expect(checkTargetedCodeItem(set, "javascript")).toEqual([
      "this is a javascript topic, so include at least one predict_output or code_challenge item",
    ]);
    expect(checkTargetedCodeItem(set, null)).toEqual([]);
  });
});

describe("formatSeenPrompts", () => {
  it("numbers prompts, flattens whitespace and trims long ones", () => {
    const text = formatSeenPrompts(["First\n  prompt", "x".repeat(500)], 12);
    expect(text).toBe(`1. First prompt\n2. ${"x".repeat(12)}...`);
    expect(formatSeenPrompts([])).toBe("(none yet)");
  });
});
