// Service layer: sources.
// All business logic for sources lives here. Server actions, route handlers and the
// worker are thin wrappers that call these functions.
//
// Write functions insert a row and enqueue `ingest-source`; the worker does the reading.
// Throw ServiceError from "@/server/errors" for failures the learner should see verbatim.
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { asc, count, desc, eq } from "drizzle-orm";
import type { CapturePayload } from "contracts";
import { z } from "zod";
import { db } from "@/server/db/client";
import { learningTopics, sourceChunks, sources } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import {
  canonicalYouTubeUrl,
  mimeMatchesKind,
  parseYouTubeVideoId,
  uploadKindForFile,
  type UploadKind,
} from "@/server/ingest/detect";
import { enqueue } from "@/server/jobs/boss";
import { QUEUES } from "@/server/jobs/queues";
import { uploadDir } from "@/server/storage";
import { createTopic, getTopic } from "@/server/services/topics";
import {
  PASTE_TEXT_MAX,
  PASTE_TITLE_MAX,
  UPLOAD_ACCEPT,
  UPLOAD_MAX_BYTES,
  type SourceStatus,
} from "@/lib/source-limits";

export {
  PASTE_TEXT_MAX,
  PASTE_TITLE_MAX,
  SOURCE_STATUSES,
  UPLOAD_ACCEPT,
  UPLOAD_MAX_BYTES,
  type SourceStatus,
} from "@/lib/source-limits";

export const urlSourceSchema = z.object({
  url: z
    .url({
      protocol: /^https?$/,
      error: "Enter a full web address starting with http:// or https://.",
    })
    .trim(),
});

export const pasteSourceSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give the pasted text a title.")
    .max(PASTE_TITLE_MAX, `Keep the title under ${PASTE_TITLE_MAX} characters.`),
  text: z
    .string()
    .trim()
    .min(1, "Paste some text first.")
    .max(PASTE_TEXT_MAX, "That is too much text for one source. Split it into parts."),
});

export const transcriptSchema = z.object({
  text: z.string().trim().min(1, "Paste the transcript first."),
});

export type SourceSummary = {
  id: string;
  topicId: string;
  type: (typeof sources.$inferSelect)["type"];
  origin: (typeof sources.$inferSelect)["origin"];
  url: string | null;
  title: string | null;
  status: SourceStatus;
  error: string | null;
  chunkCount: number;
  createdAt: Date;
  ingestedAt: Date | null;
  /** The library entry this source was added from or saved to, if any. */
  librarySourceId: string | null;
};

type SourceInsert = typeof sources.$inferInsert;

const MAX_URL_LENGTH = 2048;

async function requireTopic(topicId: string): Promise<void> {
  const found = z.uuid().safeParse(topicId).success && (await getTopic(topicId));
  if (!found) throw new ServiceError("That topic does not exist.", "not_found");
}

/** Inserts the row, then queues ingestion. A queue failure marks the row failed, never silent. */
async function createAndEnqueue(values: SourceInsert, cleanup?: () => Promise<void>) {
  const [row] = await db.insert(sources).values(values).returning({ id: sources.id });
  if (!row) throw new Error("Insert into sources returned no row.");
  try {
    await enqueue(QUEUES.ingestSource, { sourceId: row.id });
  } catch (error) {
    console.error("[sources] could not enqueue ingest-source:", error);
    await db.delete(sources).where(eq(sources.id, row.id));
    await cleanup?.();
    throw new ServiceError(
      "The background worker is not reachable, so this could not be queued. Check that the app is running with pnpm dev.",
      "unavailable",
    );
  }
  return { id: row.id };
}

export async function addUrlSource(
  topicId: string,
  url: string,
  /** Set when the source comes from the library; ingestion is unchanged. */
  options: { librarySourceId?: string } = {},
): Promise<{ id: string }> {
  await requireTopic(topicId);
  const parsed = urlSourceSchema.safeParse({ url });
  if (!parsed.success || url.length > MAX_URL_LENGTH) {
    throw new ServiceError("Enter a full web address starting with http:// or https://.");
  }
  const videoId = parseYouTubeVideoId(parsed.data.url);
  return createAndEnqueue({
    topicId,
    type: videoId ? "youtube" : "article",
    origin: "url",
    url: videoId ? canonicalYouTubeUrl(videoId) : parsed.data.url,
    librarySourceId: options.librarySourceId ?? null,
  });
}

export async function addPasteSource(
  topicId: string,
  input: { title: string; text: string },
  /** `meta` steers ingestion for sources the app writes itself (the companion course outline). */
  options: { meta?: Record<string, unknown> } = {},
): Promise<{ id: string }> {
  await requireTopic(topicId);
  const { title, text } = pasteSourceSchema.parse(input);
  // `content` holds the raw pasted text until ingestion replaces it with the normalized form.
  return createAndEnqueue({
    topicId,
    type: "text",
    origin: "paste",
    title,
    content: text,
    ...(options.meta ? { meta: options.meta } : {}),
  });
}

export type UploadInput = { filename: string; mimeType: string; bytes: Buffer };

const PDF_MAGIC = "%PDF-";

function validateUpload(upload: UploadInput): UploadKind {
  const kind = uploadKindForFile(upload.filename);
  if (!kind) {
    throw new ServiceError(`That file type is not supported. Use ${UPLOAD_ACCEPT.join(", ")}.`);
  }
  if (!mimeMatchesKind(upload.mimeType, kind)) {
    throw new ServiceError("That file's type does not match its extension.");
  }
  if (upload.bytes.length === 0) throw new ServiceError("That file is empty.");
  if (upload.bytes.length > UPLOAD_MAX_BYTES) {
    throw new ServiceError(`That file is larger than ${UPLOAD_MAX_BYTES / 1024 / 1024} MB.`);
  }
  if (kind === "pdf") {
    if (upload.bytes.subarray(0, 1024).toString("latin1").indexOf(PDF_MAGIC) < 0) {
      throw new ServiceError("That file is not a valid PDF.");
    }
  } else if (upload.bytes.subarray(0, 8192).includes(0)) {
    throw new ServiceError("That file looks binary, not text.");
  }
  return kind;
}

export async function addUploadSource(
  topicId: string,
  upload: UploadInput,
): Promise<{ id: string }> {
  await requireTopic(topicId);
  const kind = validateUpload(upload);
  const storedName = `upload${path.extname(upload.filename).toLowerCase()}`;
  const title = path.basename(upload.filename).replace(/\.[^.]+$/, "") || "Uploaded file";

  const [row] = await db
    .insert(sources)
    .values({
      topicId,
      type: kind === "pdf" ? "pdf" : kind === "html" ? "article" : "text",
      origin: "upload",
      title,
      meta: { uploadKind: kind, originalName: path.basename(upload.filename), storedName },
    })
    .returning({ id: sources.id });
  if (!row) throw new Error("Insert into sources returned no row.");

  const dir = uploadDir(row.id);
  const discard = async () => {
    await rm(dir, { recursive: true, force: true });
    await db.delete(sources).where(eq(sources.id, row.id));
  };
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, storedName), upload.bytes);
    await enqueue(QUEUES.ingestSource, { sourceId: row.id });
  } catch (error) {
    console.error("[sources] upload could not be stored or queued:", error);
    await discard();
    throw new ServiceError("That file could not be saved. Try again.", "unavailable");
  }
  return { id: row.id };
}

/**
 * Extension capture. A YouTube watch URL ignores the page text and is ingested as a YouTube
 * source (captions via yt-dlp). `payload` must already have passed validateCapture.
 */
export async function addCaptureSource(
  payload: CapturePayload,
): Promise<{ id: string; topicId: string }> {
  const topicId = await resolveCaptureTopic(payload);
  const videoId = parseYouTubeVideoId(payload.url);
  const result = await createAndEnqueue(
    videoId
      ? {
          topicId,
          type: "youtube",
          origin: "extension",
          url: canonicalYouTubeUrl(videoId),
          title: payload.title,
          meta: { captureMode: payload.mode },
        }
      : {
          topicId,
          type: "capture",
          origin: "extension",
          url: payload.url,
          title: payload.title,
          // Raw captured input lives in `content` until ingestion replaces it with markdown.
          content: payload.mode === "article" && payload.html ? payload.html : payload.text,
          meta: {
            captureMode: payload.mode,
            captureInput: payload.mode === "article" && payload.html ? "html" : "text",
            captureText: payload.mode === "article" ? payload.text : undefined,
            siteName: payload.site_name,
            capturedAt: payload.captured_at,
          },
        },
  );
  return { ...result, topicId };
}

async function resolveCaptureTopic(payload: CapturePayload): Promise<string> {
  if (payload.topic_id) {
    await requireTopic(payload.topic_id);
    return payload.topic_id;
  }
  if (!payload.new_topic) throw new ServiceError("Choose a topic or give a new topic a title.");
  const topic = await createTopic({
    title: payload.new_topic.title,
    depth: payload.new_topic.depth,
  });
  return topic.id;
}

/** Captures only list topics for the extension's picker. */
export async function listCaptureTopics(): Promise<{ id: string; title: string; depth: string }[]> {
  const rows = await db
    .select({ id: learningTopics.id, title: learningTopics.title, depth: learningTopics.depth })
    .from(learningTopics)
    .orderBy(desc(learningTopics.updatedAt));
  return rows;
}

export async function submitTranscript(sourceId: string, text: string): Promise<void> {
  const { text: transcript } = transcriptSchema.parse({ text });
  const source = await requireSource(sourceId);
  if (source.type !== "youtube") {
    throw new ServiceError("Only a video source takes a pasted transcript.");
  }
  if (source.status !== "needs_transcript" && source.status !== "failed") {
    throw new ServiceError("This video is already being read.", "conflict");
  }
  await db
    .update(sources)
    .set({
      status: "pending",
      error: null,
      content: transcript,
      meta: { ...source.meta, manualTranscript: true },
    })
    .where(eq(sources.id, sourceId));
  await enqueueExisting(sourceId, source.status);
}

export async function retrySource(sourceId: string): Promise<void> {
  const source = await requireSource(sourceId);
  if (source.status !== "failed" && source.status !== "needs_transcript") {
    throw new ServiceError("Only a source that failed can be retried.", "conflict");
  }
  await db.update(sources).set({ status: "pending", error: null }).where(eq(sources.id, sourceId));
  await enqueueExisting(sourceId, source.status);
}

async function requireSource(sourceId: string): Promise<typeof sources.$inferSelect> {
  const [source] = z.uuid().safeParse(sourceId).success
    ? await db.select().from(sources).where(eq(sources.id, sourceId))
    : [];
  if (!source) throw new ServiceError("That source no longer exists.", "not_found");
  return source;
}

/** Re-queues an existing row; on queue failure, restores the previous status instead of hanging. */
async function enqueueExisting(sourceId: string, previous: SourceStatus): Promise<void> {
  try {
    await enqueue(QUEUES.ingestSource, { sourceId });
  } catch (error) {
    console.error("[sources] could not enqueue ingest-source:", error);
    await db.update(sources).set({ status: previous }).where(eq(sources.id, sourceId));
    throw new ServiceError(
      "The background worker is not reachable. Check that the app is running with pnpm dev.",
      "unavailable",
    );
  }
}

/** Sources for a topic, oldest first, with how many chunks each produced. */
export async function listSources(topicId: string): Promise<SourceSummary[]> {
  if (!z.uuid().safeParse(topicId).success) return [];

  const chunkCounts = db
    .select({ sourceId: sourceChunks.sourceId, chunkCount: count().as("chunk_count") })
    .from(sourceChunks)
    .groupBy(sourceChunks.sourceId)
    .as("chunk_counts");

  const rows = await db
    .select({
      id: sources.id,
      topicId: sources.topicId,
      type: sources.type,
      origin: sources.origin,
      url: sources.url,
      title: sources.title,
      status: sources.status,
      error: sources.error,
      chunkCount: chunkCounts.chunkCount,
      createdAt: sources.createdAt,
      ingestedAt: sources.ingestedAt,
      librarySourceId: sources.librarySourceId,
    })
    .from(sources)
    .leftJoin(chunkCounts, eq(chunkCounts.sourceId, sources.id))
    .where(eq(sources.topicId, topicId))
    .orderBy(asc(sources.createdAt));

  return rows.map((row) => ({ ...row, chunkCount: row.chunkCount ?? 0 }));
}
