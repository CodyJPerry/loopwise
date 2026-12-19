// YouTube captions via yt-dlp: no download, subtitles only (manual first, auto otherwise).
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ServiceError } from "@/server/errors";
import type { Cue } from "../chunking/vtt";
import { parseVtt } from "../chunking/vtt";
import { canonicalYouTubeUrl } from "./detect";
import { CommandMissingError, CommandTimeoutError, run } from "./run";

const YTDLP_TIMEOUT_MS = 120_000;

/** Raised when a video exists but has no usable captions; the source goes to needs_transcript. */
export class NeedsTranscriptError extends Error {
  constructor(
    message: string,
    readonly title: string | null = null,
  ) {
    super(message);
    this.name = "NeedsTranscriptError";
  }
}

export type YouTubeExtraction = {
  videoId: string;
  title: string | null;
  channel: string | null;
  durationSeconds: number | null;
  cues: Cue[];
  language: string;
};

type InfoJson = { title?: string; channel?: string; uploader?: string; duration?: number };

/** Prefer plain "en", then other English variants; the "-orig" track last. */
export function pickSubtitleFile(files: string[]): string | null {
  const vtt = files.filter((f) => f.endsWith(".vtt"));
  const rank = (f: string) => (/\.en\.vtt$/.test(f) ? 0 : /-orig\.vtt$/.test(f) ? 2 : 1);
  return [...vtt].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0] ?? null;
}

export async function extractYouTube(videoId: string): Promise<YouTubeExtraction> {
  const dir = await mkdtemp(path.join(tmpdir(), "loopwise-yt-"));
  try {
    try {
      await run(
        "yt-dlp",
        [
          "--no-playlist",
          "--skip-download",
          "--write-subs",
          "--write-auto-subs",
          // Not "en.*": that also matches ~60 machine-translated tracks and gets rate limited (429).
          "--sub-langs",
          "en,en-US,en-GB,en-orig",
          "--ignore-errors",
          "--sub-format",
          "vtt",
          "--write-info-json",
          "--no-warnings",
          "--no-progress",
          "--socket-timeout",
          "20",
          "-o",
          path.join(dir, "%(id)s"),
          "--",
          canonicalYouTubeUrl(videoId),
        ],
        { timeoutMs: YTDLP_TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof CommandMissingError) {
        throw new NeedsTranscriptError(
          "Automatic captions need yt-dlp, which is not installed (brew install yt-dlp). Paste the transcript below instead.",
        );
      }
      if (error instanceof CommandTimeoutError) {
        throw new ServiceError("YouTube took too long to answer. Try again in a minute.");
      }
      throw error;
    }

    // yt-dlp can exit non-zero (for example a rate-limited subtitle download) after writing
    // the metadata, so judge by the files it left behind rather than its exit code.
    const files = await readdir(dir);
    const infoFile = files.find((f) => f.endsWith(".info.json"));
    if (!infoFile) {
      throw new ServiceError(
        "That video could not be found or is not available (private, removed, or region locked).",
      );
    }
    const info = JSON.parse(await readFile(path.join(dir, infoFile), "utf8")) as InfoJson;
    const title = info.title?.trim() || null;

    const subtitleFile = pickSubtitleFile(files);
    if (!subtitleFile) {
      throw new NeedsTranscriptError(
        "This video has no English captions to read. Paste its transcript below.",
        title,
      );
    }
    const cues = parseVtt(await readFile(path.join(dir, subtitleFile), "utf8"));
    if (cues.length === 0) {
      throw new NeedsTranscriptError(
        "The captions for this video were empty. Paste its transcript below.",
        title,
      );
    }
    return {
      videoId,
      title,
      channel: info.channel?.trim() || info.uploader?.trim() || null,
      durationSeconds: typeof info.duration === "number" ? info.duration : null,
      cues,
      language: subtitleFile.split(".").at(-2) ?? "en",
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
