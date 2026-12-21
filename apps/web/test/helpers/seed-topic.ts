// Seeds a topic with one ready source and four chunks, then runs the real concept map, learning
// path and module 1 quiz stages with fake client replies from test/fixtures/generation.
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { learningTopics, sourceChunks, sources } from "@/server/db/schema";
import { runConceptMap, runLearningPath, runQuiz } from "@/server/generation/stages";
import { getLearningPath } from "@/server/services/generation";
import { FakeLlmClient } from "./fake-llm";
import { insertLessons } from "./lessons";

export const reply = (name: string) =>
  JSON.parse(
    readFileSync(path.join(import.meta.dirname, "..", "fixtures", "generation", name), "utf8"),
  ) as unknown;

export const FIXTURE_ANCHORS = [
  "#lexical-scoping",
  "#closure",
  "#practical-closures",
  "#emulating-private-methods",
];

/**
 * With `lessons` (the default) every module gets one lesson, already read, so the reading gate is
 * open and the fixture can quiz, practise and assess. Pass `{ lessons: false }` to test the gate.
 */
export async function seedTopicWithQuiz(
  db: Db,
  title: string,
  options: { lessons?: boolean } = {},
) {
  const [topic] = await db.insert(learningTopics).values({ title, depth: "skim" }).returning();
  // If a later stage throws, the caller never receives the id, so its afterAll cannot clean up:
  // remove the half-built topic here instead of leaving it in the shared development database.
  try {
    return await buildSeed(db, topic!.id, options);
  } catch (error) {
    await db.delete(learningTopics).where(eq(learningTopics.id, topic!.id));
    throw error;
  }
}

async function buildSeed(db: Db, topicId: string, options: { lessons?: boolean }) {
  const topic = { id: topicId };
  const [source] = await db
    .insert(sources)
    .values({
      topicId: topic.id,
      type: "text",
      origin: "paste",
      title: "Fixture",
      status: "ready",
    })
    .returning();
  const chunks = await db
    .insert(sourceChunks)
    .values(
      FIXTURE_ANCHORS.map((label, position) => ({
        sourceId: source!.id,
        position,
        anchorKind: "heading" as const,
        anchorLabel: label,
        anchorValue: label.slice(1),
        text: `Text about ${label}`,
        tokenCount: 10,
      })),
    )
    .returning();
  const deps = (r: unknown) => ({ db, client: new FakeLlmClient([r]), model: "fake-model" });
  await runConceptMap(topic.id, deps(reply("concept-map.json")));
  await runLearningPath(topic.id, deps(reply("learning-path.json")));
  const learningPath = await getLearningPath(topic.id);
  const module1 = learningPath.modules[0]!.id;
  await runQuiz(module1, deps(reply("quiz-module-1.json")));
  if (options.lessons ?? true) {
    for (const mod of learningPath.modules) await insertLessons(db, mod.id);
  }
  return { topicId: topic.id, sourceId: source!.id, chunks, module1 };
}
