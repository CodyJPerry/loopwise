// Server-side lesson rendering: lesson markdown to LessonRich, with fenced code highlighted by the
// shared Shiki setup. Server only, so Shiki never ships to the browser; the page passes the
// result to LessonBody, which renders it as React text nodes.
import "server-only";
import {
  demoteHeading,
  parseLessonInline,
  type LessonBlock,
  type LessonRich,
} from "@/lib/lesson-markdown";
import { parseBlocks } from "@/lib/markdown";
import { highlightCode, resolveLang, type CodeLang } from "@/server/highlight";

/** `fallbackLang` is used for fences with no info string (the topic's language). */
export function renderLessonMarkdown(
  markdown: string,
  fallbackLang: CodeLang = "text",
): LessonRich {
  return {
    blocks: parseBlocks(markdown).map((block): LessonBlock => {
      switch (block.kind) {
        case "heading":
          return {
            kind: "heading",
            level: demoteHeading(block.level),
            inline: parseLessonInline(block.text),
          };
        case "paragraph":
          return { kind: "paragraph", inline: parseLessonInline(block.text) };
        case "list":
          return {
            kind: "list",
            ordered: block.ordered,
            items: block.items.map((item) => parseLessonInline(item)),
          };
        case "code": {
          const lang = resolveLang(block.info, fallbackLang);
          return { kind: "code", lang, lines: highlightCode(block.text, lang) };
        }
      }
    }),
  };
}
