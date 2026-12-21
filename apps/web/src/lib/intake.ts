// What did the learner just paste or type into the Learn add box? A pure classifier shared by the
// browser (live preview) and the server (the intake services re-check before creating anything).
// No model calls and no network: this only looks at the text. Course companions (playlists,
// course outlines, PDF chapters) are the next milestone; they plug in through `shapesFor`.
import { adapterForUrl, type CourseOutline } from "course-sites";
import { isYouTubeHost, parseYouTubeVideoId } from "@/server/ingest/detect";

export type IntakeKind =
  | { kind: "empty" }
  | { kind: "youtube-video"; url: string; videoId: string }
  | { kind: "youtube-playlist"; url: string; listId: string }
  // `site` is set when a course-site adapter reads this page, so it can become a companion program.
  | { kind: "course-outline"; url: string; site?: CourseOutline["site"] }
  | { kind: "pdf-link"; url: string }
  | { kind: "article"; url: string }
  | { kind: "pasted-text"; text: string }
  | { kind: "subject"; subject: string };

export type IntakeKindName = IntakeKind["kind"];

/** What Build can make from the input. `companion` is one module per part of a course. */
export type IntakeShape = "topic" | "program" | "companion";

export type IntakeShapeOption = {
  shape: IntakeShape;
  available: boolean;
  /** Why it is disabled, in the learner's words. Set only when `available` is false. */
  note?: string;
};

/**
 * The longest input that can still be a subject (the topic title limit). Anything longer, or with
 * a line break, is pasted text. The plan's 280 character line leaves 201 to 280 undefined; a
 * sentence that long is not a subject name, so it counts as pasted text too.
 */
export const SUBJECT_MAX_CHARS = 200;
/** Provisional titles stay short; the extracted title replaces them after ingestion. */
export const PROVISIONAL_TITLE_MAX = 80;

export const COMPANION_COMING_NEXT = "Coming next";
export const COMPANION_PREVIEW =
  "Course companion: one course per section, built from the public outline. Mark lessons watched as you go; each section unlocks for study when you have watched it.";
export const PLAYLIST_NOTICE = "Course companions are coming next. For now, add single videos.";

const COURSE_PATH = /(?<![a-z0-9])(?:courses?|curriculum|syllabus|lessons?)\b/i;
const URL_KINDS: readonly IntakeKindName[] = [
  "youtube-video",
  "youtube-playlist",
  "course-outline",
  "pdf-link",
  "article",
];

/** Kinds that carry a web address. */
export function isUrlKind(
  kind: IntakeKind,
): kind is Extract<
  IntakeKind,
  { kind: "youtube-video" | "youtube-playlist" | "course-outline" | "pdf-link" | "article" }
> {
  return URL_KINDS.includes(kind.kind);
}

/** A whole-string http(s) URL, or null. Text with spaces around other words is never a link. */
function asWebUrl(text: string): URL | null {
  if (/\s/.test(text)) return null;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function classifyUrl(raw: string, url: URL): IntakeKind {
  const videoId = parseYouTubeVideoId(raw);
  if (videoId) return { kind: "youtube-video", url: raw, videoId };

  const listId = url.searchParams.get("list");
  if (listId && isYouTubeHost(url.hostname)) {
    return { kind: "youtube-playlist", url: raw, listId };
  }

  const path = url.pathname.replace(/\/+$/, "");
  if (path.toLowerCase().endsWith(".pdf")) return { kind: "pdf-link", url: raw };
  const site = adapterForUrl(raw)?.site;
  if (site) return { kind: "course-outline", url: raw, site };
  if (COURSE_PATH.test(path)) return { kind: "course-outline", url: raw };
  return { kind: "article", url: raw };
}

export function classifyIntake(raw: string): IntakeKind {
  const text = raw.trim();
  if (text === "") return { kind: "empty" };

  const url = asWebUrl(text);
  if (url) return classifyUrl(text, url);

  if (/[\r\n]/.test(text) || text.length > SUBJECT_MAX_CHARS) {
    return { kind: "pasted-text", text };
  }
  return { kind: "subject", subject: text };
}

/** The shapes the preview offers for this input. Unavailable ones render disabled. */
export function shapesFor(kind: IntakeKind): IntakeShapeOption[] {
  const comingNext = (): IntakeShapeOption => ({
    shape: "companion",
    available: false,
    note: COMPANION_COMING_NEXT,
  });
  switch (kind.kind) {
    case "empty":
      return [];
    case "youtube-video":
    case "article":
    case "pasted-text":
      return [{ shape: "topic", available: true }];
    case "course-outline":
      if (kind.site) {
        // The companion is the default (first available); the single page stays an option.
        return [
          { shape: "companion", available: true },
          { shape: "topic", available: true },
        ];
      }
      return [{ shape: "topic", available: true }, comingNext()];
    case "pdf-link":
      return [{ shape: "topic", available: true }, comingNext()];
    case "youtube-playlist":
      return [comingNext()];
    case "subject":
      return [
        { shape: "program", available: true },
        { shape: "topic", available: true },
      ];
  }
}

/** One line under the preview when the input needs an explanation. */
export function intakeNotice(kind: IntakeKind): string | null {
  switch (kind.kind) {
    case "youtube-playlist":
      return PLAYLIST_NOTICE;
    case "course-outline":
      return kind.site
        ? COMPANION_PREVIEW
        : "This looks like a course outline. Loopwise will read this one page for now.";
    default:
      return null;
  }
}

/** True when at least one shape can be built, so the Build button may be enabled. */
export function canBuild(kind: IntakeKind): boolean {
  return shapesFor(kind).some((option) => option.available);
}

// ─── Provisional titles ──────────────────────────────────────────────────────

export type IntakeFile = { kind: "file"; filename: string };

const SKIPPED_SEGMENT = /^(?:index|default|home|amp|embed|view|page)$|^\d+$/i;
const PAGE_EXTENSION = /\.(?:html?|php|aspx?|pdf|md|txt)$/i;

function clip(text: string): string {
  return text.length <= PROVISIONAL_TITLE_MAX
    ? text
    : text.slice(0, PROVISIONAL_TITLE_MAX).trimEnd();
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** "intro-to_closures.html" becomes "intro to closures". */
function deSlug(segment: string): string {
  return safeDecode(segment)
    .replace(PAGE_EXTENSION, "")
    .replace(/[-_+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function lastMeaningfulSegment(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean).reverse();
  for (const segment of segments) {
    const words = deSlug(segment);
    if (words && !SKIPPED_SEGMENT.test(segment.replace(PAGE_EXTENSION, ""))) return words;
  }
  return "";
}

function titleFromUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return clip(raw);
  }
  const host = url.hostname.replace(/^www\./i, "");
  const segment = lastMeaningfulSegment(url.pathname);
  return clip(segment ? `${host}: ${segment}` : host);
}

/** The text before the first line break, whitespace collapsed. */
function firstLine(text: string): string {
  const line = text.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
  return line.replace(/\s+/g, " ").trim();
}

/**
 * A readable stand-in for the topic title until ingestion finds the real one. Stable: the ingest
 * pipeline recomputes it from the source to decide whether the owner has edited the title.
 */
export function provisionalTitle(input: IntakeKind | IntakeFile): string {
  switch (input.kind) {
    case "empty":
      return "";
    case "youtube-video":
      return "YouTube video";
    case "youtube-playlist":
      return "YouTube playlist";
    case "course-outline":
    case "pdf-link":
    case "article":
      return titleFromUrl(input.url);
    case "pasted-text":
      return clip(firstLine(input.text));
    case "subject":
      // A subject is the topic's title as typed, so it keeps the full title length.
      return input.subject.replace(/\s+/g, " ").trim().slice(0, SUBJECT_MAX_CHARS);
    case "file":
      return clip(
        input.filename
          .replace(/^.*[\\/]/, "")
          .replace(/\.[^.]+$/, "")
          .trim(),
      );
  }
}
