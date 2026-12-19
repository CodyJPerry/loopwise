// Shared shapes between the injected capture script, the popup and the pure logic modules.

export type CaptureMode = "article" | "selection" | "fulltext";
export type Depth = "skim" | "learn" | "master";

/** Readability output for the page, or null when Readability could not find an article. */
export interface ArticleExtract {
  title: string;
  html: string;
  text: string;
  siteName: string | null;
}

/**
 * Everything the injected script collects in one pass, so the popup can offer modes without
 * injecting again. Returned by `capture.ts` through chrome.scripting.executeScript.
 */
export interface PageSnapshot {
  url: string;
  title: string;
  siteName: string | null;
  selectionText: string;
  article: ArticleExtract | null;
  fullText: string;
  /** Set when Readability threw, so the popup can explain why Article is unavailable. */
  articleError: string | null;
}

/** The capture for one chosen mode: the `{ mode, title, url, siteName, html?, text }` contract. */
export interface CaptureResult {
  mode: CaptureMode;
  title: string;
  url: string;
  siteName: string | null;
  html?: string;
  text: string;
}

export type CaptureOutcome = { ok: true; result: CaptureResult } | { ok: false; message: string };

export interface Topic {
  id: string;
  title: string;
  depth: Depth;
}

/** What the user picked in the popup. */
export type TopicChoice =
  { kind: "existing"; topicId: string } | { kind: "new"; title: string; depth: Depth };

export interface Settings {
  appUrl: string;
  token: string;
  lastTopicId?: string;
}
