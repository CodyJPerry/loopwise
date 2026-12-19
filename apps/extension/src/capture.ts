// Injected into the active tab's top frame with chrome.scripting.executeScript. Runs in the
// extension's isolated world: it reads the DOM the user is looking at and never touches cookies.
import { Readability } from "@mozilla/readability";
import { CAPTURE_GLOBAL } from "./lib/constants";
import type { ArticleExtract, PageSnapshot } from "./lib/types";

function metaContent(selector: string): string | null {
  const value = document.querySelector<HTMLMetaElement>(selector)?.content?.trim();
  return value ? value : null;
}

const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "BR",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "LI",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TR",
  "UL",
]);

/**
 * Readability's textContent glues block elements together ("HeadingFirst sentence"), so the
 * plain text is rebuilt with a line break after every block element. Falls back to textContent
 * if the HTML cannot be parsed (for example under a strict Trusted Types policy).
 */
function blockText(html: string, fallback: string): string {
  try {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    for (const element of parsed.body.querySelectorAll("*")) {
      if (BLOCK_TAGS.has(element.tagName)) element.after("\n");
    }
    return (parsed.body.textContent ?? "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } catch {
    return fallback;
  }
}

function extractArticle(): { article: ArticleExtract | null; error: string | null } {
  try {
    // Readability rewrites the tree it parses, so it always works on a deep clone.
    const clone = document.cloneNode(true) as Document;
    const parsed = new Readability(clone).parse();
    if (!parsed || !parsed.content || !parsed.textContent?.trim()) {
      return { article: null, error: null };
    }
    return {
      article: {
        title: parsed.title ?? "",
        html: parsed.content,
        text: blockText(parsed.content, parsed.textContent),
        siteName: parsed.siteName ?? null,
      },
      error: null,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { article: null, error: `Readability failed on this page (${detail}). Try Full text.` };
  }
}

function takeSnapshot(): PageSnapshot {
  // Read the selection before Readability runs so nothing can disturb it.
  const selectionText = window.getSelection()?.toString() ?? "";
  const { article, error } = extractArticle();
  return {
    url: location.href,
    title: document.title,
    siteName:
      metaContent('meta[property="og:site_name"]') ?? metaContent('meta[name="application-name"]'),
    selectionText,
    article,
    fullText: document.body?.innerText ?? "",
    articleError: error,
  };
}

(globalThis as Record<string, unknown>)[CAPTURE_GLOBAL] = takeSnapshot;
