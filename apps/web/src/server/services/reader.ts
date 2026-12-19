// Read model for the in-app source reader (/sources/[id]). Read-only; ingestion owns writes.
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import { learningTopics, sourceChunks, sources } from "@/server/db/schema";

export type ReaderChunk = {
  position: number;
  anchorKind: (typeof sourceChunks.$inferSelect)["anchorKind"];
  anchorLabel: string;
  anchorValue: string;
  text: string;
};

export type ReaderSource = {
  id: string;
  topicId: string;
  topicTitle: string;
  type: (typeof sources.$inferSelect)["type"];
  title: string | null;
  url: string | null;
  status: (typeof sources.$inferSelect)["status"];
  error: string | null;
  chunks: ReaderChunk[];
};

/** Returns null for unknown or malformed ids so the page can render a 404. */
export async function getSourceForReader(sourceId: string): Promise<ReaderSource | null> {
  if (!z.uuid().safeParse(sourceId).success) return null;
  const [source] = await db
    .select({
      id: sources.id,
      topicId: sources.topicId,
      topicTitle: learningTopics.title,
      type: sources.type,
      title: sources.title,
      url: sources.url,
      status: sources.status,
      error: sources.error,
    })
    .from(sources)
    .innerJoin(learningTopics, eq(learningTopics.id, sources.topicId))
    .where(eq(sources.id, sourceId));
  if (!source) return null;

  const chunks = await db
    .select({
      position: sourceChunks.position,
      anchorKind: sourceChunks.anchorKind,
      anchorLabel: sourceChunks.anchorLabel,
      anchorValue: sourceChunks.anchorValue,
      text: sourceChunks.text,
    })
    .from(sourceChunks)
    .where(eq(sourceChunks.sourceId, sourceId))
    .orderBy(asc(sourceChunks.position));

  return { ...source, chunks };
}
