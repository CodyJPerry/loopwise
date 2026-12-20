// RichText: serializable, already-highlighted text. Built on the server (server/highlight) and
// rendered by components/rich-text.tsx, so Shiki never ships to the browser. It holds only
// strings and theme colour references, never HTML.
import { parseBlocks, parseInline, type Inline } from "@/lib/markdown";

export type { Inline };

/** A highlighted run of code. `color` is always a theme variable reference, never a raw value. */
export type CodeToken = { content: string; color?: string; italic?: boolean };

export type RichBlock =
  | { kind: "heading"; level: number; inline: Inline[] }
  | { kind: "paragraph"; inline: Inline[] }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "code"; lang: string; lines: CodeToken[][] };

export type RichText = { blocks: RichBlock[] };

/** Learner-safe fields of a question, pre-rendered. */
export type ItemRich = {
  prompt: RichText;
  options?: RichText[];
  /** predict_output: the program, highlighted in its language. Never its output. */
  program?: RichText;
};

/** Fields of a graded attempt, pre-rendered. Built only once an attempt exists. */
export type ResultRich = {
  feedback: RichText;
  answer: RichText;
  rubricFull: RichText | null;
  misconception: { statement: RichText; correction: RichText | null } | null;
  /** Code challenges: the reference solution, highlighted. Only ever sent after an attempt. */
  solution?: RichText;
  /** Code challenges: the learner's own submitted code, highlighted. */
  code?: RichText;
};

/** Accepts only `var(--shiki-...)`, so a token can never smuggle a style value in. */
export const THEME_COLOR = /^var\(--shiki-[a-z0-9-]+\)$/;

/**
 * Unhighlighted RichText from markdown: the same structure, code as plain lines. For tests
 * and as a safe fallback; real pages get highlighted text from server/highlight.
 */
export function plainRichText(markdown: string): RichText {
  return {
    blocks: parseBlocks(markdown).map((block): RichBlock => {
      switch (block.kind) {
        case "heading":
          return { kind: "heading", level: block.level, inline: parseInline(block.text) };
        case "paragraph":
          return { kind: "paragraph", inline: parseInline(block.text) };
        case "list":
          return { kind: "list", ordered: block.ordered, items: block.items.map(parseInline) };
        case "code":
          return {
            kind: "code",
            lang: "text",
            lines: block.text.split("\n").map((line) => (line ? [{ content: line }] : [])),
          };
      }
    }),
  };
}
