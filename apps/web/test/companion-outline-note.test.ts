// The outline note: for a topic whose source is a companion section's course outline, every stage's
// USER message gets one extra paragraph, while the system prompt and the --json-schema stay
// byte-identical to a normal topic's (they carry the prompt cache). Real Postgres, a fake client;
// nothing calls a model. Also proves the semantic checks accept lesson-cited beyond_source output.
// Skipped when Postgres is down.
import { eq } from "drizzle-orm";
import { checkConceptMap, checkQuiz } from "contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import { concepts, generations, learningTopics, sourceChunks, sources } from "@/server/db/schema";
import { loadTopicContext } from "@/server/generation/context";
import { runConceptMap } from "@/server/generation/stages";
import { loadOutlineNote } from "@/server/llm/prompts";
import { FakeLlmClient } from "./helpers/fake-llm";
import { FIXTURE_ANCHORS, reply } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[companion-outline-note.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const topicIds: string[] = [];

/** A topic with the standard four fixture chunks; `outline` marks its source as a course outline. */
async function topicWithChunks(outline: boolean): Promise<string> {
  const [topic] = await db
    .insert(learningTopics)
    .values({ title: `BE-${run} Widgets`, depth: "skim" })
    .returning();
  topicIds.push(topic!.id);
  const [source] = await db
    .insert(sources)
    .values({
      topicId: topic!.id,
      type: "text",
      origin: "paste",
      title: "Fixture",
      status: "ready",
      meta: outline ? { companion: { kind: "outline" } } : {},
    })
    .returning();
  await db.insert(sourceChunks).values(
    FIXTURE_ANCHORS.map((label, position) => ({
      sourceId: source!.id,
      position,
      anchorKind: "heading" as const,
      anchorLabel: label,
      anchorValue: label.slice(1),
      text: `Text about ${label}`,
      tokenCount: 10,
    })),
  );
  return topic!.id;
}

describe.skipIf(!dbUp)("outline note", () => {
  let plain: string;
  let outline: string;
  const conceptMap = () =>
    structuredClone(reply("concept-map.json")) as {
      concept_map: { concepts: { beyond_source?: boolean }[] };
    };

  beforeAll(async () => {
    plain = await topicWithChunks(false);
    outline = await topicWithChunks(true);
  });

  afterAll(async () => {
    for (const id of topicIds) await db.delete(learningTopics).where(eq(learningTopics.id, id));
    await pool.end();
  });

  it("loads the note only for a topic with an outline source", async () => {
    expect((await loadTopicContext(db, plain)).outlineNote).toBeNull();
    const note = (await loadTopicContext(db, outline)).outlineNote;
    expect(note?.version).toBe("companion/outline-note-v1");
    expect(note?.text).toContain("public outline");
    expect(note?.text).toContain("beyond_source");
  });

  it("adds the note to the user message and leaves system prompt and schema byte-identical", async () => {
    const plainClient = new FakeLlmClient([reply("concept-map.json")]);
    const outlineClient = new FakeLlmClient([reply("concept-map.json")]);
    await runConceptMap(plain, { db, client: plainClient, model: "fake-model" });
    await runConceptMap(outline, { db, client: outlineClient, model: "fake-model" });

    const [a] = plainClient.requests;
    const [b] = outlineClient.requests;
    const note = (await loadOutlineNote()).text;
    expect(b!.system).toBe(a!.system);
    expect(JSON.stringify(b!.schema)).toBe(JSON.stringify(a!.schema));
    expect(b!.model).toBe(a!.model);
    expect(b!.prompt).toBe(`${a!.prompt}\n\n${note}`);
    expect(a!.prompt).not.toContain("public outline");
  });

  it("records the note's version next to the stage prompt version", async () => {
    const rows = await db
      .select({ topicId: generations.topicId, promptVersion: generations.promptVersion })
      .from(generations)
      .where(eq(generations.topicId, outline));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.promptVersion.endsWith("+companion/outline-note-v1"))).toBe(true);
    const normal = await db
      .select({ promptVersion: generations.promptVersion })
      .from(generations)
      .where(eq(generations.topicId, plain));
    expect(normal.some((r) => r.promptVersion.includes("companion"))).toBe(false);
  });

  it("accepts concepts that cite a lesson chunk and are marked beyond_source", async () => {
    const [topic] = await db
      .insert(learningTopics)
      .values({ title: `BE-${run} Widgets beyond`, depth: "skim" })
      .returning();
    topicIds.push(topic!.id);
    const [source] = await db
      .insert(sources)
      .values({
        topicId: topic!.id,
        type: "text",
        origin: "paste",
        title: "Fixture",
        status: "ready",
        meta: { companion: { kind: "outline" } },
      })
      .returning();
    await db.insert(sourceChunks).values(
      FIXTURE_ANCHORS.map((label, position) => ({
        sourceId: source!.id,
        position,
        anchorKind: "heading" as const,
        anchorLabel: label,
        anchorValue: label.slice(1),
        text: `Text about ${label}`,
        tokenCount: 10,
      })),
    );
    const beyond = conceptMap();
    for (const c of beyond.concept_map.concepts) c.beyond_source = true;
    const client = new FakeLlmClient([beyond]);
    await runConceptMap(topic!.id, { db, client, model: "fake-model" });

    // First attempt passed: no retry was needed.
    expect(client.requests).toHaveLength(1);
    const stored = await db.select().from(concepts).where(eq(concepts.topicId, topic!.id));
    expect(stored).toHaveLength(beyond.concept_map.concepts.length);
    expect(stored.every((c) => c.beyondSource)).toBe(true);
  });

  it("accepts beyond_source concepts and quiz items that keep their citations (semantic checks)", () => {
    const map = conceptMap().concept_map as unknown as Parameters<typeof checkConceptMap>[0];
    for (const c of map.concepts) c.beyond_source = true;
    const chunkIds = ["c1", "c2", "c3", "c4"];
    expect(checkConceptMap(map, chunkIds, { enforceDepthRange: true })).toEqual([]);

    const quiz = structuredClone(reply("quiz-module-1.json")) as {
      quiz: Parameters<typeof checkQuiz>[0];
    };
    for (const item of quiz.quiz.items) item.beyond_source = true;
    expect(
      checkQuiz(
        quiz.quiz,
        map.concepts.map((c) => c.slug),
        chunkIds,
      ),
    ).toEqual([]);
  });
});
