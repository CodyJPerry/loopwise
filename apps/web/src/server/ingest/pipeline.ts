// The ingest pipeline: pending -> fetching -> chunking -> ready, or needs_transcript / failed.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { validate } from "contracts";
import { db } from "@/server/db/client";
import { sourceChunks, sources } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { detectAndStoreCodeLanguage } from "@/server/services/code-language";
import { chunkPieces, type DraftChunk } from "../chunking/chunk";
import { extractSource, type ExtractOptions } from "./extract";
import { NeedsTranscriptError } from "./youtube";

const GENERIC_FAILURE =
  "Something went wrong while reading this source. Try again, or add it another way.";

type SourceStatus = (typeof sources.$inferSelect)["status"];

async function setStatus(
  sourceId: string,
  status: SourceStatus,
  extra: Partial<typeof sources.$inferInsert> = {},
) {
  await db
    .update(sources)
    .set({ status, ...extra })
    .where(eq(sources.id, sourceId));
}

/** Validates every chunk against chunk.schema.json before it touches the database. */
function toRows(sourceId: string, drafts: DraftChunk[]): (typeof sourceChunks.$inferInsert)[] {
  return drafts.map((draft) => {
    const id = randomUUID();
    const check = validate("chunk", {
      id,
      source_id: sourceId,
      position: draft.position,
      anchor: draft.anchor,
      text: draft.text,
      token_count: draft.tokenCount,
    });
    if (!check.ok)
      throw new Error(`Chunk ${draft.position} is invalid: ${check.errors.join("; ")}`);
    return {
      id,
      sourceId,
      position: draft.position,
      anchorKind: draft.anchor.kind,
      anchorLabel: draft.anchor.label,
      anchorValue: draft.anchor.value,
      text: draft.text,
      tokenCount: draft.tokenCount,
    };
  });
}

export type IngestResult =
  | { status: "ready"; chunkCount: number }
  | { status: "needs_transcript" | "failed"; error: string }
  | { status: "missing" };

/**
 * Runs one source through extraction and chunking. Expected failures become a learner-readable
 * `error` on the row; only unexpected database failures throw (so the queue can retry).
 */
export async function ingestSource(
  sourceId: string,
  options: ExtractOptions = {},
): Promise<IngestResult> {
  const [source] = await db.select().from(sources).where(eq(sources.id, sourceId));
  if (!source) return { status: "missing" };

  await setStatus(sourceId, "fetching", { error: null });

  let extraction;
  try {
    extraction = await extractSource(source, options);
  } catch (error) {
    if (error instanceof NeedsTranscriptError) {
      await setStatus(sourceId, "needs_transcript", {
        error: error.message,
        title: source.title ?? error.title,
      });
      return { status: "needs_transcript", error: error.message };
    }
    return fail(sourceId, error);
  }

  try {
    await setStatus(sourceId, "chunking");
    const drafts = chunkPieces(extraction.pieces, extraction.chunkOptions);
    if (drafts.length === 0) {
      throw new ServiceError("No readable text was found in this source.");
    }
    const rows = toRows(sourceId, drafts);

    await db.transaction(async (tx) => {
      await tx.delete(sourceChunks).where(eq(sourceChunks.sourceId, sourceId));
      for (let i = 0; i < rows.length; i += 200) {
        await tx.insert(sourceChunks).values(rows.slice(i, i + 200));
      }
      await tx
        .update(sources)
        .set({
          status: "ready",
          error: null,
          content: extraction.content,
          title: extraction.title?.trim() || source.title,
          meta: { ...source.meta, ...extraction.meta },
          ingestedAt: new Date(),
        })
        .where(eq(sources.id, sourceId));
    });
    await detectLanguageQuietly(source.topicId);
    return { status: "ready", chunkCount: rows.length };
  } catch (error) {
    return fail(sourceId, error);
  }
}

/** Detection is a convenience: a failure here must not fail an ingest that already succeeded. */
async function detectLanguageQuietly(topicId: string): Promise<void> {
  try {
    await detectAndStoreCodeLanguage(topicId);
  } catch (error) {
    console.error(`[ingest] code language detection failed for topic ${topicId}:`, error);
  }
}

async function fail(sourceId: string, error: unknown): Promise<IngestResult> {
  const message = error instanceof ServiceError ? error.message : GENERIC_FAILURE;
  if (!(error instanceof ServiceError)) console.error(`[ingest] source ${sourceId} failed:`, error);
  await setStatus(sourceId, "failed", { error: message });
  return { status: "failed", error: message };
}
