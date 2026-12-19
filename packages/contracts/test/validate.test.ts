import { describe, expect, it } from "vitest";
import { validate, type SchemaId } from "../src/index.js";
import * as f from "./fixtures";

const valid: Record<SchemaId, () => unknown> = {
  "concept-map": f.conceptMap,
  "learning-path": f.learningPath,
  quiz: f.quiz,
  project: f.project,
  chunk: f.chunk,
  capture: f.capture,
  "grading-result": f.gradingResult,
  "study-guide": f.studyGuide,
};

const clone = <T>(v: T): T => structuredClone(v);
const errorsOf = (id: SchemaId, data: unknown) => {
  const result = validate(id, data);
  return result.ok ? [] : result.errors;
};

describe("valid fixtures", () => {
  it.each(Object.keys(valid) as SchemaId[])("%s accepts a valid document", (id) => {
    expect(errorsOf(id, valid[id]())).toEqual([]);
  });
});

describe("every schema rejects junk and extra properties", () => {
  it.each(Object.keys(valid) as SchemaId[])("%s", (id) => {
    expect(validate(id, null).ok).toBe(false);
    const withExtra = { ...(valid[id]() as object), surprise: 1 };
    expect(errorsOf(id, withExtra).join("\n")).toContain('unexpected property "surprise"');
  });
});

describe("concept-map", () => {
  it("allows 5 misconceptions and rejects 6", () => {
    const map = f.conceptMap();
    const m = { statement: "s", correction: "c" };
    map.concepts[0]!.misconceptions = Array(5).fill(m);
    expect(errorsOf("concept-map", map)).toEqual([]);
    map.concepts[0]!.misconceptions = Array(6).fill(m);
    expect(errorsOf("concept-map", map)[0]).toMatch(
      /misconceptions: must NOT have more than 5 items/,
    );
  });

  it("requires at least one anchor and a valid slug", () => {
    const map = f.conceptMap();
    map.concepts[0]!.anchors = [];
    map.concepts[1]!.slug = "Bad Slug";
    const errors = errorsOf("concept-map", map);
    expect(errors.some((e) => e.includes("/concepts/0/anchors"))).toBe(true);
    expect(errors.some((e) => e.includes("/concepts/1/slug"))).toBe(true);
  });

  it("resolves the local $defs anchor and rejects a malformed one", () => {
    const map = f.conceptMap();
    (map.concepts[0]!.anchors[0] as unknown as Record<string, unknown>).chunk_id = 7;
    expect(errorsOf("concept-map", map).join("\n")).toContain("/concepts/0/anchors/0/chunk_id");
  });
});

describe("quiz", () => {
  it("resolves the cross-file $ref to concept-map anchor", () => {
    const quiz = f.quiz();
    (quiz.items[0]!.anchors[0] as unknown as Record<string, unknown>).label = undefined;
    quiz.items[0]!.anchors[0] = { chunk_id: "c1" } as never;
    expect(errorsOf("quiz", quiz).join("\n")).toContain(
      '/items/0/anchors/0: missing required property "label"',
    );
  });

  it("requires anchors (minItems 1) and rejects the old single `anchor`", () => {
    const quiz = f.quiz();
    quiz.items[0]!.anchors = [];
    expect(errorsOf("quiz", quiz).some((e) => e.includes("/items/0/anchors"))).toBe(true);
    const legacy = f.quiz() as unknown as { items: Record<string, unknown>[] };
    legacy.items[0]!.anchor = { chunk_id: "c1", label: "x" };
    expect(errorsOf("quiz", legacy).join("\n")).toContain('unexpected property "anchor"');
  });

  it("requires options when kind is multiple_choice", () => {
    const quiz = f.quiz();
    delete quiz.items[1]!.options;
    expect(errorsOf("quiz", quiz).join("\n")).toContain(
      '/items/1: missing required property "options"',
    );
  });

  it("requires at least 2 options for multiple_choice", () => {
    const quiz = f.quiz();
    quiz.items[1]!.options = [{ text: "only", correct: true }];
    expect(errorsOf("quiz", quiz).join("\n")).toContain("/items/1/options");
  });

  it("does not require options for other kinds, and accepts beyond_source", () => {
    const quiz = f.quiz();
    quiz.items[0]!.beyond_source = true;
    expect(errorsOf("quiz", quiz)).toEqual([]);
  });
});

describe("project", () => {
  it("accepts beyond_source and rejects a non-boolean", () => {
    const p = clone(f.project());
    p.beyond_source = true;
    expect(errorsOf("project", p)).toEqual([]);
    (p as unknown as Record<string, unknown>).beyond_source = "yes";
    expect(errorsOf("project", p).join("\n")).toContain("/beyond_source");
  });
});

describe("chunk", () => {
  it("rejects an unknown anchor kind and a negative position", () => {
    const c = f.chunk();
    (c.anchor as unknown as Record<string, unknown>).kind = "line";
    c.position = -1;
    const errors = errorsOf("chunk", c).join("\n");
    expect(errors).toContain("/anchor/kind: must be one of");
    expect(errors).toContain("/position");
  });
});

describe("capture", () => {
  it("requires exactly one of topic_id and new_topic", () => {
    const both = { ...f.capture(), topic_id: "t1" };
    expect(validate("capture", both).ok).toBe(false);
    const neither = f.capture() as unknown as Record<string, unknown>;
    delete neither.new_topic;
    expect(validate("capture", neither).ok).toBe(false);
    const existing = { ...f.capture(), topic_id: "t1" } as Record<string, unknown>;
    delete existing.new_topic;
    expect(validate("capture", existing).ok).toBe(true);
  });

  it("requires html in article mode only", () => {
    const article = f.capture() as unknown as Record<string, unknown>;
    delete article.html;
    expect(errorsOf("capture", article).join("\n")).toContain('missing required property "html"');
    expect(validate("capture", { ...article, mode: "selection" }).ok).toBe(true);
  });

  it("rejects a bad url, bad timestamp and oversized text", () => {
    expect(validate("capture", { ...f.capture(), url: "not a url" }).ok).toBe(false);
    expect(validate("capture", { ...f.capture(), captured_at: "yesterday" }).ok).toBe(false);
    expect(validate("capture", { ...f.capture(), text: "x".repeat(5_000_001) }).ok).toBe(false);
  });
});

describe("grading-result", () => {
  it("requires reread when score is below 0.7", () => {
    const g = f.gradingResult() as unknown as Record<string, unknown>;
    delete g.reread;
    expect(errorsOf("grading-result", g).join("\n")).toContain(
      'missing required property "reread"',
    );
    expect(validate("grading-result", { ...g, score: 0.7 }).ok).toBe(true);
    expect(validate("grading-result", { ...g, score: 1 }).ok).toBe(true);
  });

  it("keeps score within 0..1", () => {
    expect(validate("grading-result", { ...f.gradingResult(), score: 1.2 }).ok).toBe(false);
    expect(validate("grading-result", { ...f.gradingResult(), score: -0.1 }).ok).toBe(false);
  });
});

describe("study-guide", () => {
  it("allows a key term with no anchors (semantic check enforces beyond_source)", () => {
    const g = f.studyGuide();
    g.key_terms[0]!.anchors = [];
    expect(errorsOf("study-guide", g)).toEqual([]);
  });

  it("rejects an unknown question kind and a missing overview", () => {
    const g = f.studyGuide() as unknown as Record<string, unknown>;
    delete g.overview;
    (g.expect as { kind: string }[])[0]!.kind = "essay";
    const errors = errorsOf("study-guide", g).join("\n");
    expect(errors).toContain('missing required property "overview"');
    expect(errors).toContain("/expect/0/kind: must be one of");
  });

  it("resolves the cross-file anchor $ref in key_terms and read", () => {
    const g = f.studyGuide();
    g.read[0]!.anchor = { chunk_id: "c1" } as never;
    g.key_terms[0]!.anchors = [{ label: "x" } as never];
    const errors = errorsOf("study-guide", g).join("\n");
    expect(errors).toContain('/read/0/anchor: missing required property "label"');
    expect(errors).toContain('/key_terms/0/anchors/0: missing required property "chunk_id"');
  });

  it("accepts code_challenge as an expected question kind", () => {
    const g = f.studyGuide();
    g.expect.push({
      kind: "code_challenge",
      description: "Write a small function and explain why it works.",
    });
    expect(errorsOf("study-guide", g)).toEqual([]);
  });

  it("requires at least one concept", () => {
    const g = f.studyGuide();
    g.concepts = [];
    expect(errorsOf("study-guide", g).join("\n")).toContain("/concepts");
  });
});
