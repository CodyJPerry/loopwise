// Turns a source row into pieces ready for the chunker. Pure of database writes: the pipeline
// owns status transitions and persistence.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ServiceError } from "@/server/errors";
import type { sources } from "@/server/db/schema";
import { uploadDir } from "../storage";
import type { ChunkOptions, Piece } from "../chunking/chunk";
import { hasMarkdownHeadings, markdownToPieces, textToPieces } from "../chunking/markdown";
import { outlineToPieces } from "../chunking/outline";
import { cuesToPieces, parseStampedTranscript, type Cue } from "../chunking/vtt";
import { isOutlineSource } from "@/lib/companion";
import { parseYouTubeVideoId } from "./detect";
import { htmlToMarkdown } from "./html";
import { extractPdfPages, pagesToPieces } from "./pdf";
import { fetchHtml, type FetchOptions } from "./url";
import { extractYouTube } from "./youtube";

type SourceRow = typeof sources.$inferSelect;

export type Extraction = {
  title: string | null;
  /** Normalized text stored on the source row. */
  content: string;
  pieces: Piece[];
  chunkOptions: ChunkOptions;
  meta: Record<string, unknown>;
};

export type ExtractOptions = { fetch?: FetchOptions };

const NO_MERGE: ChunkOptions = { mergeTarget: 0 };

/** Markdown with headings keeps them; anything else is split into numbered paragraphs. */
export function textToExtractionPieces(text: string): { pieces: Piece[]; content: string } {
  const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const content = withoutBom.replace(/\r\n?/g, "\n").trim();
  const pieces = hasMarkdownHeadings(content) ? markdownToPieces(content) : textToPieces(content);
  return { pieces, content };
}

function fromHtml(html: string, baseUrl?: string): Extraction {
  const page = htmlToMarkdown(html, baseUrl);
  const realIds = [...page.headingIds.values()].flat();
  return {
    title: page.title,
    content: page.markdown,
    pieces: markdownToPieces(page.markdown, { headingIds: page.headingIds }),
    chunkOptions: {},
    meta: { siteName: page.siteName, headingIds: realIds },
  };
}

function fromCues(cues: Cue[], meta: Record<string, unknown>, title: string | null): Extraction {
  const pieces = cuesToPieces(cues);
  return {
    title,
    content: pieces.map((p) => `[${p.anchor.label}] ${p.text}`).join("\n\n"),
    pieces,
    chunkOptions: NO_MERGE,
    meta,
  };
}

function readString(meta: Record<string, unknown>, key: string): string | undefined {
  const value = meta[key];
  return typeof value === "string" ? value : undefined;
}

async function readUpload(source: SourceRow): Promise<{ bytes: Buffer; filePath: string }> {
  const stored = readString(source.meta, "storedName");
  if (!stored) throw new ServiceError("The uploaded file is missing. Upload it again.");
  const filePath = path.join(uploadDir(source.id), path.basename(stored));
  try {
    return { bytes: await readFile(filePath), filePath };
  } catch {
    throw new ServiceError("The uploaded file is missing. Upload it again.");
  }
}

async function extractYouTubeSource(source: SourceRow): Promise<Extraction> {
  const videoId = source.url ? parseYouTubeVideoId(source.url) : null;
  if (!videoId) throw new ServiceError("That is not a YouTube video link.");
  const base = { videoId, youtubeUrl: `https://www.youtube.com/watch?v=${videoId}` };

  if (source.meta.manualTranscript === true && source.content) {
    const cues = parseStampedTranscript(source.content);
    if (cues) return fromCues(cues, { ...base, transcript: "pasted-timed" }, source.title);
    const { pieces, content } = textToExtractionPieces(source.content);
    return {
      title: source.title,
      content,
      pieces,
      chunkOptions: {},
      meta: { ...base, transcript: "pasted" },
    };
  }

  const video = await extractYouTube(videoId);
  return fromCues(
    video.cues,
    {
      ...base,
      channel: video.channel,
      durationSeconds: video.durationSeconds,
      captionLanguage: video.language,
      transcript: "captions",
    },
    video.title,
  );
}

async function extractUpload(source: SourceRow): Promise<Extraction> {
  const kind = readString(source.meta, "uploadKind");
  const { bytes, filePath } = await readUpload(source);
  if (kind === "pdf") {
    const pages = await extractPdfPages(filePath);
    const pieces = pagesToPieces(pages);
    return {
      title: source.title,
      content: pieces.map((p) => `[${p.anchor.label}]\n${p.text}`).join("\n\n"),
      pieces,
      chunkOptions: {},
      meta: { pageCount: pages.length },
    };
  }
  const text = bytes.toString("utf8");
  if (kind === "html") {
    const extraction = fromHtml(text);
    return { ...extraction, title: extraction.title ?? source.title };
  }
  const { pieces, content } = textToExtractionPieces(text);
  return { title: source.title, content, pieces, chunkOptions: {}, meta: {} };
}

/**
 * A companion section's outline (written by the app, see lib/companion.ts): one chunk per lesson,
 * anchored "Lesson n: title", never merged with its neighbours.
 */
function extractCourseOutline(source: SourceRow): Extraction {
  const content = (source.content ?? "").replace(/\r\n?/g, "\n").trim();
  return {
    title: source.title,
    content,
    pieces: outlineToPieces(content),
    chunkOptions: NO_MERGE,
    meta: {},
  };
}

function extractCapture(source: SourceRow): Extraction {
  const raw = source.content ?? "";
  const mode = readString(source.meta, "captureMode");
  const textFallback = readString(source.meta, "captureText") ?? "";

  if (mode === "article" && source.meta.captureInput === "html") {
    try {
      const extraction = fromHtml(raw, source.url ?? undefined);
      return { ...extraction, title: source.title ?? extraction.title };
    } catch (error) {
      if (!(error instanceof ServiceError) || !textFallback.trim()) throw error;
    }
  }
  const { pieces, content } = textToExtractionPieces(mode === "article" ? textFallback : raw);
  return { title: source.title, content, pieces, chunkOptions: {}, meta: {} };
}

export async function extractSource(
  source: SourceRow,
  options: ExtractOptions = {},
): Promise<Extraction> {
  if (source.type === "youtube") return extractYouTubeSource(source);

  switch (source.origin) {
    case "url": {
      if (!source.url) throw new ServiceError("This source has no web address.");
      const page = await fetchHtml(source.url, options.fetch);
      const extraction = fromHtml(page.html, page.finalUrl);
      return {
        ...extraction,
        title: extraction.title ?? source.title,
        meta: { ...extraction.meta, finalUrl: page.finalUrl },
      };
    }
    case "upload":
      return extractUpload(source);
    case "paste": {
      if (isOutlineSource(source.meta)) return extractCourseOutline(source);
      const { pieces, content } = textToExtractionPieces(source.content ?? "");
      return { title: source.title, content, pieces, chunkOptions: {}, meta: {} };
    }
    case "extension":
      return extractCapture(source);
  }
}
