// Reading time for a lesson, computed from its text. The model's own `estimated_minutes` ran about
// 3x too long in a real run (6 min stated, about 2 min of reading), so it is only a fallback for a
// payload with no sections. Pure.

const WORDS_PER_MINUTE = 200;
const SECONDS_PER_CODE_LINE = 4;
/** A lesson always takes at least this long to open, read the box and mark it read. */
export const MIN_LESSON_MINUTES = 2;
export const MAX_LESSON_MINUTES = 30;

type MinutesInput = {
  estimated_minutes?: number;
  sections?: { heading?: string; body_markdown?: string }[];
  objectives?: string[];
  clear_on?: string[];
};

const FENCE = /^\s*(```|~~~)/;

function splitProseAndCode(markdown: string): { words: number; codeLines: number } {
  let words = 0;
  let codeLines = 0;
  let inCode = false;
  for (const line of markdown.split("\n")) {
    if (FENCE.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      if (line.trim() !== "") codeLines += 1;
    } else {
      words += line.split(/\s+/).filter(Boolean).length;
    }
  }
  return { words, codeLines };
}

const clamp = (n: number) => Math.min(MAX_LESSON_MINUTES, Math.max(MIN_LESSON_MINUTES, n));

/** Whole minutes: prose at about 200 words per minute plus a few seconds per code line, rounded up. */
export function lessonMinutes(payload: MinutesInput): number {
  const sections = payload.sections ?? [];
  if (sections.length === 0) {
    const fallback = payload.estimated_minutes;
    return clamp(Number.isFinite(fallback) ? Math.round(fallback as number) : MIN_LESSON_MINUTES);
  }
  let words = 0;
  let codeLines = 0;
  for (const s of sections) {
    words += (s.heading ?? "").split(/\s+/).filter(Boolean).length;
    const part = splitProseAndCode(s.body_markdown ?? "");
    words += part.words;
    codeLines += part.codeLines;
  }
  for (const text of [...(payload.objectives ?? []), ...(payload.clear_on ?? [])]) {
    words += text.split(/\s+/).filter(Boolean).length;
  }
  const seconds = (words / WORDS_PER_MINUTE) * 60 + codeLines * SECONDS_PER_CODE_LINE;
  return clamp(Math.ceil(seconds / 60));
}
