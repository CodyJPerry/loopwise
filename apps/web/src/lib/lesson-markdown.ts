// The lesson markdown grammar, pure and client-safe. Blocks come from the shared parser in
// lib/markdown (headings, fenced code, lists, paragraphs); inline text gets a richer grammar than
// quiz text: code spans, strong, emphasis and links. Nothing here produces HTML: the result is
// data rendered as React text nodes (components/lesson/lesson-body.tsx), so raw HTML in a lesson
// shows as literal text and can never run.

import type { CodeToken } from "@/lib/rich-text";

export type LessonInline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; children: LessonInline[] }
  | { kind: "em"; children: LessonInline[] }
  /** Only ever an http or https URL (see `safeHref`). */
  | { kind: "link"; href: string; children: LessonInline[] };

export type LessonBlock =
  /** Section headings are h2 on the page, so headings inside a body are h3 or h4. */
  | { kind: "heading"; level: 3 | 4; inline: LessonInline[] }
  | { kind: "paragraph"; inline: LessonInline[] }
  | { kind: "list"; ordered: boolean; items: LessonInline[][] }
  | { kind: "code"; lang: string; lines: CodeToken[][] };

export type LessonRich = { blocks: LessonBlock[] };

/** `#` and `##` become h3, anything deeper h4. */
export const demoteHeading = (level: number): 3 | 4 => (level <= 2 ? 3 : 4);

/**
 * The URL when it is an absolute http or https link, else null. Rejects javascript:, data:,
 * vbscript:, protocol-relative and relative URLs, and anything with whitespace or control
 * characters that a browser might strip into a different scheme.
 */
export function safeHref(url: string): string | null {
  // eslint-disable-next-line no-control-regex -- the point is to reject control characters
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return parsed.href;
}

// One pass, earliest match wins; alternatives in priority order:
//   1-2 code span (any number of backticks), 3-4 link, 5 strong (** or __), 6 em (* or _).
// Underscore emphasis needs non-word characters around it, so snake_case stays text.
const INLINE =
  /(`+)([\s\S]*?[^`])\1(?!`)|\[([^\]\n]+)\]\(([^()\s]+)\)|\*\*(?=\S)([\s\S]*?\S)\*\*|(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])|(?<![\w_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w_])/g;

function pushText(out: LessonInline[], text: string) {
  if (!text) return;
  const prev = out.at(-1);
  if (prev?.kind === "text") prev.text += text;
  else out.push({ kind: "text", text });
}

/** Inline markdown to runs. Links do not nest; a link with an unsafe URL keeps only its text. */
export function parseLessonInline(text: string, inLink = false): LessonInline[] {
  const out: LessonInline[] = [];
  let last = 0;
  for (const match of text.matchAll(new RegExp(INLINE))) {
    const index = match.index ?? 0;
    pushText(out, text.slice(last, index));
    last = index + match[0].length;
    const [, , code, linkText, linkUrl, strong, em, underscoreEm] = match;
    if (code !== undefined) {
      // CommonMark: one leading and trailing space is stripped when both are there.
      const trimmed = /^ .* $/.test(code) && code.trim() !== "" ? code.slice(1, -1) : code;
      out.push({ kind: "code", text: trimmed });
    } else if (linkText !== undefined && linkUrl !== undefined) {
      const href = inLink ? null : safeHref(linkUrl);
      const children = parseLessonInline(linkText, true);
      if (href) out.push({ kind: "link", href, children });
      else {
        for (const child of children) {
          if (child.kind === "text") pushText(out, child.text);
          else out.push(child);
        }
      }
    } else if (strong !== undefined) {
      out.push({ kind: "strong", children: parseLessonInline(strong, inLink) });
    } else {
      out.push({ kind: "em", children: parseLessonInline(em ?? underscoreEm ?? "", inLink) });
    }
  }
  pushText(out, text.slice(last));
  return out;
}

/** Plain text of runs, for tests and accessible names. */
export function inlineText(runs: LessonInline[]): string {
  return runs
    .map((r) => (r.kind === "text" || r.kind === "code" ? r.text : inlineText(r.children)))
    .join("");
}
