import { describe, expect, it } from "vitest";
import { displaySubject, normalizeSubject, normalizeSubjects, subjectsMatch } from "@/lib/subjects";

describe("normalizeSubject", () => {
  it("trims and lowercases", () => {
    expect(normalizeSubject("JavaScript")).toBe("javascript");
    expect(normalizeSubject("  javascript ")).toBe("javascript");
  });

  it("joins whitespace runs with single hyphens", () => {
    expect(normalizeSubject("Web APIs")).toBe("web-apis");
    expect(normalizeSubject("  machine \t  learning  basics ")).toBe("machine-learning-basics");
    expect(normalizeSubject("web--apis")).toBe("web-apis");
  });

  it("returns an empty string for blank input", () => {
    expect(normalizeSubject("   ")).toBe("");
  });
});

describe("normalizeSubjects", () => {
  it("drops blanks and duplicates, keeping first-seen order", () => {
    expect(normalizeSubjects(["JavaScript", " javascript ", "", "Web APIs", "web  apis"])).toEqual([
      "javascript",
      "web-apis",
    ]);
  });
});

describe("displaySubject", () => {
  it("turns hyphens back into spaces", () => {
    expect(displaySubject("web-apis")).toBe("web apis");
  });
});

describe("subjectsMatch", () => {
  const topic = {
    title: "JavaScript closures",
    goal: "Understand scope and the Node.js event loop",
  };

  it("matches a subject found in the title or the goal", () => {
    expect(subjectsMatch(topic, ["javascript"])).toBe(true);
    expect(subjectsMatch(topic, ["scope"])).toBe(true);
    expect(subjectsMatch(topic, ["node"])).toBe(true);
  });

  it("is case and punctuation insensitive", () => {
    expect(subjectsMatch({ title: "NODE.JS basics" }, ["node", "javascript"])).toBe(true);
  });

  it("needs every word of a multi-word subject", () => {
    expect(subjectsMatch({ title: "Web APIs for beginners" }, ["web-apis"])).toBe(true);
    expect(subjectsMatch({ title: "The web" }, ["web-apis"])).toBe(false);
  });

  it("matches whole words only", () => {
    expect(subjectsMatch({ title: "JavaScript" }, ["java"])).toBe(false);
    expect(subjectsMatch({ title: "Pythonic code" }, ["python"])).toBe(false);
  });

  it("matches nothing for an unrelated topic, no subjects or a missing goal", () => {
    expect(subjectsMatch({ title: "Baking bread" }, ["javascript"])).toBe(false);
    expect(subjectsMatch(topic, [])).toBe(false);
    expect(subjectsMatch({ title: "Rust", goal: null }, ["rust"])).toBe(true);
  });

  it("handles symbols in names", () => {
    expect(subjectsMatch({ title: "Learning C++ templates" }, ["c++"])).toBe(true);
    expect(subjectsMatch({ title: "Learning C basics" }, ["c++"])).toBe(false);
  });
});
