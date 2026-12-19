// Pure logic that turns a page snapshot plus the popup's choices into a validated CapturePayload.
import { validateCapture, type CapturePayload } from "contracts/capture";
import { isYouTubeVideoUrl } from "./urls";
import type {
  CaptureMode,
  CaptureOutcome,
  CaptureResult,
  PageSnapshot,
  TopicChoice,
} from "./types";

export interface ModeOption {
  mode: CaptureMode;
  label: string;
  available: boolean;
  hint: string;
}

const TITLE_MAX = 500;
const SITE_NAME_MAX = 200;
const NEW_TOPIC_TITLE_MAX = 200;
/** The app refuses request bodies over 5 MB (bytes, not characters), whatever the schema allows. */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;

function hasText(value: string | null | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Which capture modes the popup offers for this page. Selection appears only when text is
 * highlighted, Full text appears when Readability found no article (or as a fallback choice).
 */
export function modeOptions(snapshot: PageSnapshot): ModeOption[] {
  const articleOk = snapshot.article !== null && hasText(snapshot.article.text);
  const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
  return [
    {
      mode: "article",
      label: "Article",
      available: articleOk,
      hint: articleOk
        ? "The main content, cleaned up like reader view."
        : (snapshot.articleError ?? "No article found on this page. Try Full text."),
    },
    {
      mode: "selection",
      label: "Selection",
      available: hasText(snapshot.selectionText),
      hint: hasText(snapshot.selectionText)
        ? `The ${words(snapshot.selectionText)} words you highlighted.`
        : "Highlight text on the page first to use this.",
    },
    {
      mode: "fulltext",
      label: "Full text",
      available: hasText(snapshot.fullText),
      hint: hasText(snapshot.fullText)
        ? "All visible text on the page, including menus."
        : "This page has no visible text.",
    },
  ];
}

/** Selection wins when the user highlighted text; otherwise Article, then Full text. */
export function defaultMode(snapshot: PageSnapshot): CaptureMode | null {
  const available = modeOptions(snapshot).filter((option) => option.available);
  const preferred: CaptureMode[] = ["selection", "article", "fulltext"];
  return preferred.find((mode) => available.some((option) => option.mode === mode)) ?? null;
}

/** Narrows a snapshot to the `{ mode, title, url, siteName, html?, text }` capture for one mode. */
export function resultForMode(snapshot: PageSnapshot, mode: CaptureMode): CaptureOutcome {
  const base = {
    title: pickTitle(snapshot),
    url: snapshot.url,
    siteName: snapshot.article?.siteName || snapshot.siteName,
  };
  switch (mode) {
    case "article": {
      const article = snapshot.article;
      if (!article || !hasText(article.text)) {
        return {
          ok: false,
          message:
            snapshot.articleError ?? "Readability could not find an article here. Use Full text.",
        };
      }
      return {
        ok: true,
        result: {
          ...base,
          mode,
          title: hasText(article.title) ? article.title.trim() : base.title,
          html: article.html,
          text: article.text.trim(),
        },
      };
    }
    case "selection":
      if (!hasText(snapshot.selectionText)) {
        return { ok: false, message: "No text is selected on the page." };
      }
      return { ok: true, result: { ...base, mode, text: snapshot.selectionText.trim() } };
    case "fulltext":
      if (!hasText(snapshot.fullText)) {
        return { ok: false, message: "The page has no visible text to capture." };
      }
      return { ok: true, result: { ...base, mode, text: snapshot.fullText.trim() } };
  }
}

function pickTitle(snapshot: PageSnapshot): string {
  if (hasText(snapshot.title)) return snapshot.title.trim();
  return snapshot.url;
}

/**
 * Builds the wire payload. YouTube videos are ingested from captions server-side, so a page with
 * no usable DOM text still sends (the schema needs non-empty text, so the title stands in).
 */
export function buildPayload(
  result: CaptureResult,
  choice: TopicChoice,
  capturedAt: Date,
): CapturePayload {
  const text = hasText(result.text)
    ? result.text
    : isYouTubeVideoUrl(result.url)
      ? result.title || result.url
      : result.text;

  const payload: CapturePayload = {
    url: result.url,
    title: result.title.slice(0, TITLE_MAX),
    mode: result.mode,
    text,
    captured_at: capturedAt.toISOString(),
  };
  if (hasText(result.siteName)) payload.site_name = result.siteName.trim().slice(0, SITE_NAME_MAX);
  if (result.mode === "article" && result.html !== undefined) payload.html = result.html;

  if (choice.kind === "existing") {
    payload.topic_id = choice.topicId;
  } else {
    payload.new_topic = {
      title: choice.title.trim().slice(0, NEW_TOPIC_TITLE_MAX),
      depth: choice.depth,
    };
  }
  return payload;
}

export type PreparedPayload =
  { ok: true; payload: CapturePayload } | { ok: false; errors: string[] };

/**
 * Runs the shared capture schema (CSP-safe precompiled validator) and translates the most likely
 * failures into plain sentences. Raw schema messages are kept for anything unexpected.
 */
export function preparePayload(
  result: CaptureResult,
  choice: TopicChoice,
  capturedAt: Date,
): PreparedPayload {
  if (choice.kind === "new" && !hasText(choice.title)) {
    return { ok: false, errors: ["Give the new topic a title."] };
  }
  if (choice.kind === "existing" && !hasText(choice.topicId)) {
    return { ok: false, errors: ["Pick a topic."] };
  }
  const payload = buildPayload(result, choice, capturedAt);
  const validation = validateCapture(payload);
  if (!validation.ok) return { ok: false, errors: validation.errors.map(explainSchemaError) };
  if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > MAX_BODY_BYTES) {
    return {
      ok: false,
      errors: [
        "This capture is over the 5 MB limit Loopwise accepts. Try Selection for a part of it.",
      ],
    };
  }
  return { ok: true, payload: validation.data };
}

const FRIENDLY_ERRORS: Array<[RegExp, string]> = [
  [
    /^\/text: must NOT have more than/,
    "The captured text is over 5,000,000 characters. Try Selection.",
  ],
  [
    /^\/html: must NOT have more than/,
    "The article HTML is over 5,000,000 characters. Try Full text or Selection.",
  ],
  [/^\/text: must NOT have fewer than/, "There is no text to send."],
  [/^\/url: must match format "uri"/, "This page's address is not a valid URL."],
  [/^\/url: must NOT have more than/, "This page's address is too long to capture."],
];

function explainSchemaError(line: string): string {
  for (const [pattern, message] of FRIENDLY_ERRORS) {
    if (pattern.test(line)) return message;
  }
  return line;
}
