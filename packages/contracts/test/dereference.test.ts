import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { dereferenceFor, SCHEMA_IDS, validate, type SchemaId } from "../src/index.js";
import * as f from "./fixtures";

const fixtures: Record<SchemaId, () => unknown> = {
  lessons: f.lessons,
  "concept-map": f.conceptMap,
  "learning-path": f.learningPath,
  quiz: f.quiz,
  project: f.project,
  chunk: f.chunk,
  capture: f.capture,
  "grading-result": f.gradingResult,
  "study-guide": f.studyGuide,
  "program-research": f.programResearch,
  "program-draft": f.programDraft,
  "project-brief": f.projectBrief,
  "project-review": f.projectReview,
  "course-redraft": f.courseRedraft,
  "program-replan": f.programReplan,
};

const keysDeep = (value: unknown, found = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, found));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      found.add(k);
      keysDeep(v, found);
    }
  }
  return found;
};

describe("dereferenceFor", () => {
  it.each(SCHEMA_IDS)("%s is self-contained (no $ref, $defs or $id)", async (id) => {
    const schema = await dereferenceFor(id);
    const keys = keysDeep(schema);
    expect(keys.has("$ref")).toBe(false);
    expect(keys.has("$defs")).toBe(false);
    expect(keys.has("$id")).toBe(false);
    expect(JSON.stringify(schema)).not.toContain("concept-map.schema.json");
  });

  it.each(SCHEMA_IDS)("%s accepts the same fixture as the registered schema", async (id) => {
    const standalone = new Ajv2020({ allErrors: true });
    addFormats(standalone);
    const check = standalone.compile(await dereferenceFor(id));
    expect(check(fixtures[id]())).toBe(true);
    expect(validate(id, fixtures[id]()).ok).toBe(true);
  });

  it("inlines the cross-file anchor into quiz items", async () => {
    const schema = (await dereferenceFor("quiz")) as {
      properties: {
        items: { items: { properties: { anchors: { items: { required: string[] } } } } };
      };
    };
    expect(schema.properties.items.items.properties.anchors.items.required).toEqual([
      "chunk_id",
      "label",
    ]);
  });

  it("returns an independent copy each call", async () => {
    const a = (await dereferenceFor("quiz")) as { title: string };
    a.title = "mutated";
    expect(((await dereferenceFor("quiz")) as { title: string }).title).toBe("Quiz");
  });
});
