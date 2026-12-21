// The validate-and-retry loop with a fake client at the LlmClient boundary.
import { readFileSync } from "node:fs";
import path from "node:path";
import { checkConceptMap } from "contracts";
import { describe, expect, it } from "vitest";
import { LlmError } from "@/server/llm/errors";
import {
  generateValidated,
  generationEnvelopeSchema,
  GenerationValidationError,
  type AttemptRecord,
  type GenerationSpec,
} from "@/server/llm/generate";
import { FakeLlmClient } from "./helpers/fake-llm";

const conceptMapReply = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, "fixtures", "generation", "concept-map.json"),
    "utf8",
  ),
) as { concept_map: { concepts: { anchors: { chunk_id: string }[] }[] } };

const ALLOWED = ["c1", "c2", "c3", "c4"];

const spec: GenerationSpec<"concept-map"> = {
  stage: "concept-map",
  schemaId: "concept-map",
  system: "SYSTEM",
  prompt: "Build the map.",
  promptVersion: "system/v1+concept-map/v1",
  model: "test-model",
  check: (map) => checkConceptMap(map, ALLOWED, { enforceDepthRange: true }),
};

function withBadChunk() {
  const bad = structuredClone(conceptMapReply);
  bad.concept_map.concepts[0]!.anchors[0]!.chunk_id = "c99";
  return bad;
}

function setup(replies: unknown[]) {
  const client = new FakeLlmClient(replies);
  const records: AttemptRecord[] = [];
  return {
    client,
    records,
    deps: { client, record: async (r: AttemptRecord) => void records.push(r) },
  };
}

describe("generateValidated", () => {
  it("returns valid output on the first attempt and logs one row", async () => {
    const { client, records, deps } = setup([conceptMapReply]);
    const result = await generateValidated(spec, deps);
    expect(result.attempts).toBe(1);
    expect(result.data.concepts).toHaveLength(5);
    expect(client.requests).toHaveLength(1);
    expect(records).toMatchObject([{ attempt: 1, validationOk: true, validationErrors: [] }]);
    expect(records[0]!.usage.cacheReadTokens).toBe(5);
  });

  it("retries once with the semantic errors appended, then succeeds", async () => {
    const { client, records, deps } = setup([withBadChunk(), conceptMapReply]);
    const result = await generateValidated(spec, deps);
    expect(result.attempts).toBe(2);
    expect(records.map((r) => r.validationOk)).toEqual([false, true]);
    expect(records[0]!.validationErrors.join()).toContain("unknown chunk c99");

    const retry = client.requests[1]!;
    expect(retry.prompt.startsWith(spec.prompt)).toBe(true);
    expect(retry.prompt).toContain("unknown chunk c99");
    expect(retry.prompt).toContain("valid ids are c1..c4");
    // The system prompt and schema stay identical so the retry hits the CLI cache.
    expect(retry.system).toBe(client.requests[0]!.system);
    expect(retry.schema).toEqual(client.requests[0]!.schema);
  });

  it("fails after a second invalid output and logs both attempts", async () => {
    const { records, deps } = setup([withBadChunk(), { learning_path: {} }]);
    const error = await generateValidated(spec, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GenerationValidationError);
    expect((error as GenerationValidationError).errors.join()).toContain("concept_map");
    expect((error as GenerationValidationError).learnerMessage).toMatch(/did not pass validation/);
    expect(records.map((r) => [r.attempt, r.validationOk])).toEqual([
      [1, false],
      [2, false],
    ]);
  });

  it("reports schema (Ajv) errors, not only semantic ones", async () => {
    const broken = structuredClone(conceptMapReply) as unknown as {
      concept_map: Record<string, unknown>;
    };
    delete broken.concept_map.edges;
    const { records, deps } = setup([broken, conceptMapReply]);
    await generateValidated(spec, deps);
    expect(records[0]!.validationErrors.join()).toMatch(/edges/);
  });

  it("logs and rethrows CLI errors without a validation retry", async () => {
    const { client, records, deps } = setup([new LlmError("usage_limit", "429: limit")]);
    const error = await generateValidated(spec, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).retryable).toBe(true);
    expect(client.requests).toHaveLength(1);
    expect(records).toMatchObject([{ attempt: 1, validationOk: false }]);
    expect(records[0]!.validationErrors[0]).toContain("usage_limit");
  });
});

describe("generation envelope schema", () => {
  it("is byte-identical across calls so every stage shares the CLI prompt cache", async () => {
    const a = JSON.stringify(await generationEnvelopeSchema());
    const b = JSON.stringify(await generationEnvelopeSchema());
    expect(a).toBe(b);
    expect(a).not.toContain("$ref");
    const schema = JSON.parse(a) as { properties: Record<string, unknown> };
    // Slots are only ever appended (each addition rewrites the cache once). Assessment and
    // targeted practice reuse the quiz slot, so they need none of their own.
    expect(Object.keys(schema.properties)).toEqual([
      "concept_map",
      "learning_path",
      "quiz",
      "study_guide",
      "lessons",
    ]);
  });
});
