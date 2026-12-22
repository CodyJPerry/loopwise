// HTML to clean markdown: Readability picks the article, turndown keeps headings and code.
// Real element ids of headings are collected from the original page for deep links.
import { Readability } from "@mozilla/readability";
import { JSDOM, VirtualConsole } from "jsdom";
import TurndownService from "turndown";
import { ServiceError } from "@/server/errors";
import { normalizeHeadingKey } from "../chunking/markdown";

export type HtmlExtraction = {
  title: string | null;
  siteName: string | null;
  markdown: string;
  /** Heading text (normalized) to the real element ids found on the page. */
  headingIds: Map<string, string[]>;
};

const MIN_ARTICLE_CHARS = 200;

function createTurndown(): TurndownService {
  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
  });
  // Links and images cost tokens and add nothing for learning: keep the words only.
  turndown.addRule("plainLinks", { filter: "a", replacement: (content) => content });
  turndown.addRule("noImages", {
    filter: (node) => ["IMG", "PICTURE", "SVG"].includes(node.nodeName.toUpperCase()),
    replacement: () => "",
  });
  turndown.addRule("flatHeadings", {
    filter: ["h1", "h2", "h3", "h4", "h5", "h6"],
    replacement: (_content, node) => {
      const level = Number(node.nodeName.slice(1));
      const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      return text ? `\n\n${"#".repeat(level)} ${text}\n\n` : "";
    },
  });
  // <pre> without an inner <code> (common on docs sites) still becomes a fenced block.
  turndown.addRule("barePre", {
    filter: (node) =>
      node.nodeName === "PRE" && !Array.from(node.childNodes).some((c) => c.nodeName === "CODE"),
    replacement: (_content, node) =>
      `\n\n\`\`\`\n${(node.textContent ?? "").replace(/\n$/, "")}\n\`\`\`\n\n`,
  });
  return turndown;
}

function collectHeadingIds(document: Document): Map<string, string[]> {
  const ids = new Map<string, string[]>();
  for (const heading of document.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    // Only the heading's own id (or one inside it): a wrapping tab or section id such as "tab-1"
    // would deep link to the container and was once shown as the passage name.
    const id = heading.id || heading.querySelector("[id]")?.id;
    const key = normalizeHeadingKey(heading.textContent ?? "");
    if (!id || !key) continue;
    ids.set(key, [...(ids.get(key) ?? []), id]);
  }
  return ids;
}

const plain = (text: string) =>
  text
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/**
 * Readability sometimes drops the lead paragraph that sits between the page title and the
 * article body (docs sites wrap it in its own section). Recover paragraphs that follow the h1
 * and precede the first paragraph Readability did keep, but only when such an anchor paragraph
 * is found within a few paragraphs, so unrelated page furniture is never pulled in.
 */
function recoverLead(document: Document, markdown: string): string[] {
  const h1 = document.querySelector("h1");
  if (!h1) return [];
  // Only the start counts: a lead paragraph is often repeated verbatim further down the page.
  const kept = plain(markdown).slice(0, 1500);
  const candidates = [...document.querySelectorAll("p")]
    .filter((p) => h1.compareDocumentPosition(p) & 4 /* DOCUMENT_POSITION_FOLLOWING */)
    .filter((p) => !p.closest("nav, aside, footer, header, form, [role=navigation]"))
    .map((p) => plain(p.textContent ?? ""))
    .filter((text) => text.length >= 40)
    .slice(0, 6);

  const anchorIndex = candidates.findIndex((text) => kept.includes(text.slice(0, 40)));
  if (anchorIndex <= 0) return [];
  return [...document.querySelectorAll("p")]
    .filter((p) => h1.compareDocumentPosition(p) & 4)
    .filter((p) => !p.closest("nav, aside, footer, header, form, [role=navigation]"))
    .filter((p) => plain(p.textContent ?? "").length >= 40)
    .slice(0, anchorIndex)
    .map((p) => (p.textContent ?? "").replace(/\s+/g, " ").trim());
}

function tidyMarkdown(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function htmlToMarkdown(html: string, baseUrl?: string): HtmlExtraction {
  // Scripts are never run and subresources never loaded; console noise (CSS parse errors) is dropped.
  const dom = new JSDOM(html, { url: baseUrl, virtualConsole: new VirtualConsole() });
  try {
    const { document } = dom.window;
    document.querySelectorAll(".example-header").forEach((node) => node.remove());
    const headingIds = collectHeadingIds(document);
    const pageTitle = document.title.trim() || null;
    const turndown = createTurndown();

    const article = new Readability(document.cloneNode(true) as Document, {
      charThreshold: MIN_ARTICLE_CHARS,
    }).parse();

    let markdown = article?.content ? tidyMarkdown(turndown.turndown(article.content)) : "";
    if (article?.content && markdown.length >= MIN_ARTICLE_CHARS) {
      const lead = recoverLead(document, markdown);
      if (lead.length > 0) markdown = `${lead.join("\n\n")}\n\n${markdown}`;
    }
    if (markdown.length < MIN_ARTICLE_CHARS) {
      // Readability found no article (index pages, short docs): fall back to the body.
      document
        .querySelectorAll("script, style, nav, footer, header, aside, noscript")
        .forEach((n) => n.remove());
      markdown = tidyMarkdown(turndown.turndown(document.body?.innerHTML ?? ""));
    }
    if (markdown.length < 40) {
      throw new ServiceError(
        "No readable text was found on that page. If it needs a login or builds itself with scripts, open it in your browser and use the extension.",
      );
    }
    return {
      title: article?.title?.trim() || pageTitle,
      siteName: article?.siteName?.trim() || null,
      markdown,
      headingIds,
    };
  } finally {
    dom.window.close();
  }
}
