// Loads what a generation stage needs from the database: the topic and its ready chunks as a
// short-id catalog, and builds the (cache-friendly) system prompt.
import { CODE_LANGUAGES, type CodeLanguage } from "contracts";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getConfig } from "@/config";
import { isOutlineSource } from "@/lib/companion";
import type { Db } from "@/server/db/client";
import { learningTopics, sourceChunks, sources } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import {
  buildCatalog,
  renderChunkBlock,
  renderChunkIndex,
  type CatalogChunk,
  type ChunkCatalog,
} from "@/server/llm/chunks-block";
import { loadOutlineNote, loadPrompt, type LoadedPrompt } from "@/server/llm/prompts";

export type Topic = typeof learningTopics.$inferSelect;
export type Depth = Topic["depth"];

export type TopicContext = {
  topic: Topic;
  /** The topic's code language, or null: no code challenges. */
  codeLanguage: CodeLanguage | null;
  catalog: ChunkCatalog;
  /** True when the ready chunks exceed LONG_SOURCE_TOKEN_THRESHOLD: two-pass concept map. */
  long: boolean;
  /** Added to every stage's user message when a source is a course outline (not the system prompt). */
  outlineNote: LoadedPrompt | null;
};

/**
 * `learning_topics.code_language` (migration 0004), read defensively: before the column exists,
 * or for any unexpected value, the topic has no code language and gets no code challenges.
 */
export function codeLanguageOf(topic: object): CodeLanguage | null {
  const value = "codeLanguage" in topic ? (topic as { codeLanguage?: unknown }).codeLanguage : null;
  return (CODE_LANGUAGES as readonly unknown[]).includes(value) ? (value as CodeLanguage) : null;
}

export async function loadTopicContext(db: Db, topicId: string): Promise<TopicContext> {
  const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
  if (!topic) throw new ServiceError("That topic does not exist.", "not_found");

  const sourceRows = await db
    .select({
      id: sources.id,
      type: sources.type,
      title: sources.title,
      url: sources.url,
      meta: sources.meta,
    })
    .from(sources)
    .where(and(eq(sources.topicId, topicId), eq(sources.status, "ready")))
    .orderBy(asc(sources.createdAt), asc(sources.id));

  const chunkRows = sourceRows.length
    ? await db
        .select({
          id: sourceChunks.id,
          sourceId: sourceChunks.sourceId,
          position: sourceChunks.position,
          anchorLabel: sourceChunks.anchorLabel,
          text: sourceChunks.text,
          tokenCount: sourceChunks.tokenCount,
        })
        .from(sourceChunks)
        .where(
          inArray(
            sourceChunks.sourceId,
            sourceRows.map((s) => s.id),
          ),
        )
    : [];

  if (chunkRows.length === 0) {
    throw new ServiceError("This topic has no ready sources to learn from yet.", "invalid");
  }
  const catalog = buildCatalog(sourceRows, chunkRows);
  const hasOutline = sourceRows.some((s) => isOutlineSource(s.meta));
  return {
    topic,
    codeLanguage: codeLanguageOf(topic),
    catalog,
    long: catalog.totalTokens > getConfig().longSourceTokenThreshold,
    outlineNote: hasOutline ? await loadOutlineNote() : null,
  };
}

/** What the system prompt carries after the shared preamble. */
export type SystemContent =
  { kind: "all" } | { kind: "subset"; chunks: readonly CatalogChunk[] } | { kind: "index" };

/**
 * Preamble + chunk material. For a normal-size topic every stage uses `{ kind: "all" }`, so the
 * system prompt is byte-identical across the concept map, learning path and quiz calls and the
 * CLI serves it from cache after the first call.
 */
export async function buildSystemPrompt(
  catalog: ChunkCatalog,
  content: SystemContent,
): Promise<{ text: string; version: string }> {
  const preamble = await loadPrompt("system");
  const material =
    content.kind === "all"
      ? renderChunkBlock(catalog)
      : content.kind === "subset"
        ? renderChunkBlock(catalog, content.chunks)
        : renderChunkIndex(catalog);
  return { text: `${preamble.text}\n\n${material}\n`, version: preamble.version };
}

export const goalText = (topic: Topic) => topic.goal?.trim() || "(none given)";

/** Concept count instruction per depth (docs/PRODUCT.md depth table). */
export function conceptCountText(depth: Depth): string {
  switch (depth) {
    case "skim":
      return "between 5 and 10 concepts: the core ideas only.";
    case "learn":
      return "between 10 and 25 concepts: the full map of what the subject covers.";
    case "master":
      return "as many as the subject warrants: the full map plus edge cases and subtleties.";
  }
}

/** Quiz items per concept per depth (docs/PRODUCT.md: skim 1-2, learn 3-5, master 5+). */
export function itemCountText(depth: Depth, conceptCount: number): string {
  const per = { skim: [1, 2], learn: [3, 5], master: [5, 7] }[depth];
  const [lo, hi] = per as [number, number];
  const atLeast = depth === "master" ? `at least ${lo}` : `${lo} to ${hi}`;
  return `Write ${atLeast} items per concept for this module's ${conceptCount} concepts (roughly ${lo * conceptCount} to ${hi * conceptCount} items in total, fewer when items cover several concepts).`;
}
