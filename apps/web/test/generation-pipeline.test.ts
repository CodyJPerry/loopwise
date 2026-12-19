// Generation stages against real Postgres with a fake LlmClient (the only replaced seam):
// short id translation, persistence, the generations log, status handling and the getters.
// Skipped (with a reason) when Postgres is unreachable.
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  activities,
  attempts,
  concepts,
  conceptSources,
  generations,
  learningTopics,
  misconceptions,
  pathModules,
  sourceChunks,
  sources,
} from "@/server/db/schema";
import { ATTEMPTS_EXIST_MESSAGE } from "@/server/generation/persist";
import { runConceptMap, runLearningPath, runQuiz } from "@/server/generation/stages";
import { LlmError } from "@/server/llm/errors";
import {
  getConceptMap,
  getLearningPath,
  processConceptMapJob,
  processQuizJob,
  startGeneration,
} from "@/server/services/generation";
import { FakeLlmClient } from "./helpers/fake-llm";

const reply = (name: string) =>
  JSON.parse(
    readFileSync(path.join(import.meta.dirname, "fixtures", "generation", name), "utf8"),
  ) as unknown;

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[generation-pipeline.test] Postgres is not reachable; skipping integration tests.");
}

const ANCHORS = [
  "#lexical-scoping",
  "#closure",
  "#practical-closures",
  "#emulating-private-methods",
];

describe.skipIf(!dbUp)("generation pipeline (fake client)", () => {
  let topicId: string;
  const chunkIdByLabel = new Map<string, string>();
  const clients: FakeLlmClient[] = [];
  const deps = (replies: unknown[]) => {
    const client = new FakeLlmClient(replies);
    clients.push(client);
    return { db, client, model: "fake-model" };
  };

  beforeAll(async () => {
    const [topic] = await db
      .insert(learningTopics)
      .values({ title: "Closures fixture", depth: "skim" })
      .returning();
    topicId = topic!.id;
    const [source] = await db
      .insert(sources)
      .values({ topicId, type: "text", origin: "paste", title: "Fixture", status: "ready" })
      .returning();
    const rows = await db
      .insert(sourceChunks)
      .values(
        ANCHORS.map((label, position) => ({
          sourceId: source!.id,
          position,
          anchorKind: "heading" as const,
          anchorLabel: label,
          anchorValue: label.slice(1),
          text: `Text about ${label}`,
          tokenCount: 10,
        })),
      )
      .returning({ id: sourceChunks.id, label: sourceChunks.anchorLabel });
    for (const r of rows) chunkIdByLabel.set(r.label, r.id);
  });

  afterAll(async () => {
    if (topicId) await db.delete(learningTopics).where(eq(learningTopics.id, topicId));
    await pool.end();
  });

  it("persists a fixture concept map, translating short ids to chunk uuids", async () => {
    const result = await runConceptMap(topicId, deps([reply("concept-map.json")]));
    expect(result).toEqual({ conceptCount: 5, passes: "single" });

    const rows = await db
      .select({ slug: concepts.slug, chunkId: conceptSources.chunkId })
      .from(conceptSources)
      .innerJoin(concepts, eq(concepts.id, conceptSources.conceptId))
      .where(eq(concepts.topicId, topicId));
    const cited = (slug: string) =>
      rows
        .filter((r) => r.slug === slug)
        .map((r) => r.chunkId)
        .sort();
    expect(cited("lexical-scope")).toEqual([chunkIdByLabel.get("#lexical-scoping")]);
    expect(cited("closure")).toEqual(
      [chunkIdByLabel.get("#closure"), chunkIdByLabel.get("#practical-closures")].sort(),
    );

    const [mis] = await db
      .select()
      .from(misconceptions)
      .innerJoin(concepts, eq(concepts.id, misconceptions.conceptId))
      .where(and(eq(concepts.topicId, topicId), eq(concepts.slug, "lexical-scope")));
    expect(mis!.misconceptions.chunkId).toBe(chunkIdByLabel.get("#lexical-scoping"));

    const [beyond] = await db
      .select()
      .from(concepts)
      .where(and(eq(concepts.topicId, topicId), eq(concepts.slug, "loop-closure-pitfall")));
    expect(beyond!.beyondSource).toBe(true);
  });

  it("returns the concept map in prerequisite order with resolved citations", async () => {
    const view = await getConceptMap(topicId);
    expect(view.concepts.map((c) => c.slug)).toEqual([
      "lexical-scope",
      "closure",
      "function-factory",
      "private-methods",
      "loop-closure-pitfall",
    ]);
    const closure = view.concepts[1]!;
    expect(closure.prerequisites).toEqual(["lexical-scope"]);
    expect(closure.citations.map((c) => [c.position, c.label])).toEqual([
      [1, "#closure"],
      [2, "#practical-closures"],
    ]);
    expect(view.edges).toHaveLength(5);
  });

  it("persists the learning path and a module quiz with uuid anchors", async () => {
    expect(await runLearningPath(topicId, deps([reply("learning-path.json")]))).toMatchObject({
      moduleCount: 2,
    });
    const path = await getLearningPath(topicId);
    expect(
      path.modules.map((m) => [m.position, m.concepts.map((c) => c.slug), m.quizStatus]),
    ).toEqual([
      [1, ["lexical-scope", "closure"], "none"],
      [2, ["function-factory", "private-methods", "loop-closure-pitfall"], "none"],
    ]);

    const module1 = path.modules[0]!.id;
    expect(await runQuiz(module1, deps([reply("quiz-module-1.json")]))).toMatchObject({
      itemCount: 2,
    });
    const items = await db
      .select()
      .from(activities)
      .where(eq(activities.moduleId, module1))
      .orderBy(asc(activities.position));
    expect(items).toHaveLength(2);
    const anchors = (items[1]!.payload as { anchors: { chunk_id: string }[] }).anchors;
    expect(anchors.map((a) => a.chunk_id)).toEqual([
      chunkIdByLabel.get("#closure"),
      chunkIdByLabel.get("#practical-closures"),
    ]);
    expect(items[0]!.difficulty).toBe(1);
    expect(items[1]!.difficulty).toBe(2); // no item difficulty: falls back to the concept's

    const after = await getLearningPath(topicId);
    expect(after.modules[0]).toMatchObject({ quizStatus: "ready", itemCount: 2 });
  });

  it("sends a byte-identical system prompt to every stage (CLI cache reuse)", () => {
    const systems = clients.slice(0, 3).map((c) => c.requests[0]!.system);
    expect(new Set(systems).size).toBe(1);
    expect(systems[0]).toContain('<chunk id="c1" source="s1" anchor="#lexical-scoping">');
  });

  it("logs every model call to generations", async () => {
    const rows = await db
      .select()
      .from(generations)
      .where(eq(generations.topicId, topicId))
      .orderBy(asc(generations.createdAt));
    expect(rows.map((r) => [r.stage, r.model, r.validationOk, r.attempts])).toEqual([
      ["concept-map", "fake-model", true, 1],
      ["learning-path", "fake-model", true, 1],
      ["quiz", "fake-model", true, 1],
    ]);
    expect(rows[0]).toMatchObject({
      promptVersion: "system/v2+concept-map/v1",
      cacheReadTokens: 5,
    });
    expect(rows[2]!.moduleId).not.toBeNull();
  });

  it("marks a module quiz failed after two invalid outputs", async () => {
    const path = await getLearningPath(topicId);
    const module2 = path.modules[1]!.id;
    const bad = { quiz: { module: 2, items: [] } };
    await processQuizJob(module2, { lastAttempt: false }, deps([bad, bad]));
    const [row] = await db.select().from(pathModules).where(eq(pathModules.id, module2));
    expect(row!.quizStatus).toBe("failed");
    expect(row!.quizError).toMatch(/did not pass validation/);
  });

  it("rethrows retryable CLI errors for pg-boss, and fails on the last attempt", async () => {
    const limit = () => new LlmError("usage_limit", "429: Claude usage limit reached");
    await expect(
      processConceptMapJob(topicId, { lastAttempt: false }, deps([limit()])),
    ).rejects.toThrow(LlmError);
    let [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
    expect(topic!.generationStatus).toBe("mapping");
    expect(topic!.generationError).toMatch(/retry automatically/);

    await processConceptMapJob(topicId, { lastAttempt: true }, deps([limit()]));
    [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
    expect(topic!.generationStatus).toBe("failed");
    expect(topic!.generationError).toMatch(/retries ran out/);
    // A failed run leaves the previous map in place.
    expect((await getConceptMap(topicId)).concepts).toHaveLength(5);
  });

  it("refuses to regenerate the concept map once an attempt exists", async () => {
    const module1 = (await getLearningPath(topicId)).modules[0]!.id;
    const [activity] = await db
      .select()
      .from(activities)
      .where(eq(activities.moduleId, module1))
      .limit(1);
    await db.insert(attempts).values({
      activityId: activity!.id,
      response: { text: "where it is written" },
      score: 1,
      feedback: {},
    });
    await expect(startGeneration(topicId)).rejects.toThrow(ATTEMPTS_EXIST_MESSAGE);
    await expect(runConceptMap(topicId, deps([reply("concept-map.json")]))).rejects.toThrow(
      ATTEMPTS_EXIST_MESSAGE,
    );
  });
});
