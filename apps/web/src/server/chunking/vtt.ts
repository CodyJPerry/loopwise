// WebVTT parsing for YouTube captions. Auto-captions repeat the previous line inside every
// cue ("rolling captions"), so lines already emitted are dropped.
import type { Piece } from "./chunk";
import { estimateTokens } from "./tokens";

export type Cue = { start: number; end: number; text: string };

const TIMING = /^((?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})/;

export function parseTimestamp(raw: string): number {
  const parts = raw.replace(",", ".").split(":").map(Number);
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Cues with markup stripped and rolling repeats removed. */
export function parseVtt(vtt: string): Cue[] {
  const lines = vtt.replace(/\r\n?/g, "\n").split("\n");
  const cues: Cue[] = [];
  const recent: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const timing = TIMING.exec(lines[i]!);
    if (!timing) continue;

    const body: string[] = [];
    i += 1;
    while (i < lines.length && lines[i]!.trim() !== "") {
      body.push(lines[i]!);
      i += 1;
    }

    const fresh: string[] = [];
    for (const raw of body) {
      const line = decodeEntities(raw.replace(/<[^>]*>/g, ""))
        .replace(/\s+/g, " ")
        .trim();
      if (!line || recent.includes(line)) continue;
      fresh.push(line);
      recent.push(line);
      if (recent.length > 6) recent.shift();
    }
    if (fresh.length === 0) continue;
    cues.push({
      start: parseTimestamp(timing[1]!),
      end: parseTimestamp(timing[2]!),
      text: fresh.join(" "),
    });
  }
  return cues;
}

export function formatTime(totalSeconds: number): string {
  const seconds = Math.floor(totalSeconds);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export type WindowOptions = {
  /** Close a window once it spans this long, at the next pause. */
  targetSeconds?: number;
  /** Close a window at the first pause after this long. */
  minSeconds?: number;
  pauseSeconds?: number;
  maxTokens?: number;
};

/** Windows cues into ~2-3 minute pieces capped at maxTokens, preferring to break at pauses. */
export function cuesToPieces(cues: Cue[], options: WindowOptions = {}): Piece[] {
  const targetSeconds = options.targetSeconds ?? 180;
  const minSeconds = options.minSeconds ?? 120;
  const pauseSeconds = options.pauseSeconds ?? 1.5;
  const maxTokens = options.maxTokens ?? 1500;

  const pieces: Piece[] = [];
  let windowStart = 0;
  let parts: string[] = [];
  let lastEnd = 0;

  const close = () => {
    if (parts.length === 0) return;
    pieces.push({
      anchor: {
        kind: "time",
        label: `t=${formatTime(windowStart)}`,
        value: String(Math.floor(windowStart)),
      },
      text: parts.join(" "),
    });
    parts = [];
  };

  for (const cue of cues) {
    if (parts.length > 0) {
      const elapsed = cue.start - windowStart;
      const pause = cue.start - lastEnd;
      const tokens = estimateTokens(parts.join(" ") + " " + cue.text);
      if (
        elapsed >= targetSeconds ||
        tokens > maxTokens ||
        (elapsed >= minSeconds && pause >= pauseSeconds)
      ) {
        close();
      }
    }
    if (parts.length === 0) windowStart = cue.start;
    parts.push(cue.text);
    lastEnd = cue.end;
  }
  close();
  return pieces;
}

const STAMPED_LINE = /^\s*\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?\s+(.+)$/;

/** A pasted transcript whose lines start with timestamps ("12:40 text") becomes cues. */
export function parseStampedTranscript(text: string): Cue[] | null {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((l) => l.trim());
  const stamped = lines.map((line) => ({ line, match: STAMPED_LINE.exec(line) }));
  if (stamped.filter((s) => s.match).length < Math.max(3, lines.length / 2)) return null;

  const cues: Cue[] = [];
  for (const { line, match } of stamped) {
    if (match) {
      const start = parseTimestamp(match[1]!);
      cues.push({ start, end: start, text: match[2]!.trim() });
    } else if (cues.length > 0) {
      const last = cues.at(-1)!;
      last.text = `${last.text} ${line.trim()}`;
    }
  }
  // Each cue ends where the next begins so pause logic treats them as continuous speech.
  cues.forEach((cue, i) => {
    cue.end = cues[i + 1]?.start ?? cue.start;
  });
  return cues;
}
