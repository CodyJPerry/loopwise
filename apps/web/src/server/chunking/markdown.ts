// Markdown and plain text to pieces: split by headings, then by paragraphs.
import { isIdLikeLabel } from "@/lib/anchor-label";
import type { Anchor, Piece } from "./chunk";

type Block = { kind: "heading"; level: number; text: string } | { kind: "body"; text: string };

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

export function slugifyHeading(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "section";
}

/** Splits markdown into heading and body blocks. Blank lines inside code fences do not split. */
export function parseBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  let buffer: string[] = [];
  let inFence = false;

  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) blocks.push({ kind: "body", text });
    buffer = [];
  };

  for (const line of markdown.split("\n")) {
    if (FENCE.test(line)) inFence = !inFence;
    const heading = inFence ? null : HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: "heading", level: heading[1]!.length, text: heading[2]!.trim() });
    } else if (!inFence && line.trim() === "") {
      flush();
    } else {
      buffer.push(line);
    }
  }
  flush();
  return blocks;
}

/** Plain text blocks: blank-line separated, else one block per line. */
export function splitPlainParagraphs(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];
  const byBlankLine = normalized.split(/\n{2,}/).map((p) => p.trim());
  const paragraphs = byBlankLine.length > 1 ? byBlankLine : normalized.split(/\n/);
  return paragraphs.map((p) => p.trim()).filter(Boolean);
}

const MAX_LABEL_CHARS = 80;

/**
 * The readable name of a passage that starts at a heading: the heading's own words. A heading
 * that is empty or only an id-like token (for example "tab-1") is not readable, so the passage
 * is named by its number instead. The deep-link value (a real element id or a slug) is kept
 * separately in `anchor.value` and never shown as the label.
 */
export function headingLabel(headingText: string, passageNumber: number): string {
  if (isIdLikeLabel(headingText)) return `¶ ${passageNumber}`;
  const text = headingText
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || isIdLikeLabel(text)) return `¶ ${passageNumber}`;
  return text.length > MAX_LABEL_CHARS ? `${text.slice(0, MAX_LABEL_CHARS - 1).trimEnd()}…` : text;
}

export type MarkdownOptions = {
  /** Real element ids by heading text, from the original HTML page (queue per duplicate). */
  headingIds?: Map<string, string[]>;
};

export function markdownToPieces(markdown: string, options: MarkdownOptions = {}): Piece[] {
  const blocks = parseBlocks(markdown.replace(/\r\n?/g, "\n"));
  const pieces: Piece[] = [];
  const usedSlugs = new Map<string, number>();
  const ids = new Map([...(options.headingIds ?? [])].map(([k, v]) => [k, [...v]]));

  let paragraphNumber = 0;
  let current: { anchor: Anchor; lines: string[] } | null = null;
  const pushCurrent = () => {
    if (current) pieces.push({ anchor: current.anchor, text: current.lines.join("\n\n") });
    current = null;
  };

  for (const block of blocks) {
    if (block.kind === "heading") {
      pushCurrent();
      const realId = ids.get(normalizeHeadingKey(block.text))?.shift();
      const base = realId ?? slugifyHeading(block.text);
      const seen = usedSlugs.get(base) ?? 0;
      usedSlugs.set(base, seen + 1);
      const value = realId || seen === 0 ? base : `${base}-${seen + 1}`;
      current = {
        anchor: { kind: "heading", label: headingLabel(block.text, pieces.length + 1), value },
        lines: [`${"#".repeat(block.level)} ${block.text}`],
      };
      continue;
    }
    if (current) {
      current.lines.push(block.text);
    } else {
      // Text before the first heading is anchored by paragraph number.
      paragraphNumber += 1;
      pieces.push({
        anchor: {
          kind: "paragraph",
          label: `¶ ${paragraphNumber}`,
          value: String(paragraphNumber),
        },
        text: block.text,
      });
    }
  }
  pushCurrent();
  return pieces;
}

/** Plain text (no headings): one piece per paragraph, anchored "¶ n". */
export function textToPieces(text: string): Piece[] {
  return splitPlainParagraphs(text).map((paragraph, index) => ({
    anchor: { kind: "paragraph", label: `¶ ${index + 1}`, value: String(index + 1) },
    text: paragraph,
  }));
}

export function normalizeHeadingKey(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Text with at least one markdown heading goes through the markdown path. */
export function hasMarkdownHeadings(text: string): boolean {
  return parseBlocks(text).some((block) => block.kind === "heading");
}
