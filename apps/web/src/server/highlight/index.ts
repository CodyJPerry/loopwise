// Server-side syntax highlighting. Fine-grained Shiki core with the JavaScript regex engine (no
// Oniguruma WASM), a fixed language set and one singleton highlighter. Output is RichText:
// strings plus theme variable references, rendered as React text nodes by RichTextView.
import "server-only";
import { createHash } from "node:crypto";
import { createHighlighterCoreSync, type HighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import css from "shiki/langs/css.mjs";
import html from "shiki/langs/html.mjs";
import javascript from "shiki/langs/javascript.mjs";
import json from "shiki/langs/json.mjs";
import jsx from "shiki/langs/jsx.mjs";
import python from "shiki/langs/python.mjs";
import shellscript from "shiki/langs/shellscript.mjs";
import sql from "shiki/langs/sql.mjs";
import tsx from "shiki/langs/tsx.mjs";
import typescript from "shiki/langs/typescript.mjs";
import { parseBlocks, parseInline } from "@/lib/markdown";
import {
  THEME_COLOR,
  type CodeToken,
  type ItemRich,
  type ResultRich,
  type RichBlock,
  type RichText,
} from "@/lib/rich-text";
import type { RichLearnerItem } from "@/lib/quiz";
import type { LearnerItem } from "@/server/services/quizzes";
import { resolveLang, topicCodeLang, type CodeLang } from "./languages";
import { Lru } from "./lru";
import { NOTEBOOK_THEME, NOTEBOOK_THEME_NAME } from "./theme";

export { resolveLang, topicCodeLang, type CodeLang };

const CACHE_SIZE = 2000;
/** Above this a block is shown unhighlighted: tokenizing huge pastes is not worth the time. */
const MAX_HIGHLIGHT_CHARS = 20_000;
const DEFAULT_COLOR = "var(--shiki-foreground)";
const COMMENT_COLOR = "var(--shiki-token-comment)";

let highlighter: HighlighterCore | undefined;

function getHighlighter(): HighlighterCore {
  highlighter ??= createHighlighterCoreSync({
    themes: [NOTEBOOK_THEME],
    langs: [javascript, typescript, jsx, tsx, python, json, shellscript, html, css, sql],
    engine: createJavaScriptRegexEngine(),
  });
  return highlighter;
}

const cache = new Lru<string, RichText>(CACHE_SIZE);

function plainLines(code: string): CodeToken[][] {
  return code.split("\n").map((line) => (line ? [{ content: line }] : []));
}

/** Tokens for one code block. Adjacent runs of the same colour are merged to keep payloads small. */
export function highlightCode(code: string, lang: CodeLang): CodeToken[][] {
  if (lang === "text" || code.length > MAX_HIGHLIGHT_CHARS) return plainLines(code);
  let tokens;
  try {
    tokens = getHighlighter().codeToTokens(code, { lang, theme: NOTEBOOK_THEME_NAME }).tokens;
  } catch {
    return plainLines(code);
  }
  return tokens.map((line) => {
    const out: CodeToken[] = [];
    for (const token of line) {
      const raw = token.color ?? DEFAULT_COLOR;
      const color = raw !== DEFAULT_COLOR && THEME_COLOR.test(raw) ? raw : undefined;
      const italic = raw === COMMENT_COLOR || ((token.fontStyle ?? 0) & 1) === 1 || undefined;
      const prev = out.at(-1);
      if (prev && prev.color === color && prev.italic === italic) prev.content += token.content;
      else
        out.push({
          content: token.content,
          ...(color ? { color } : {}),
          ...(italic ? { italic } : {}),
        });
    }
    return out;
  });
}

function build(markdown: string, fallback: CodeLang): RichText {
  return {
    blocks: parseBlocks(markdown).map((block): RichBlock => {
      switch (block.kind) {
        case "heading":
          return { kind: "heading", level: block.level, inline: parseInline(block.text) };
        case "paragraph":
          return { kind: "paragraph", inline: parseInline(block.text) };
        case "list":
          return { kind: "list", ordered: block.ordered, items: block.items.map(parseInline) };
        case "code": {
          const lang = resolveLang(block.info, fallback);
          return { kind: "code", lang, lines: highlightCode(block.text, lang) };
        }
      }
    }),
  };
}

export type RichOptions = { fallbackLang?: CodeLang };

/** Markdown to highlighted RichText, cached by a hash of the text and fallback language. */
export function toRichText(markdown: string, opts: RichOptions = {}): RichText {
  const fallback = opts.fallbackLang ?? "text";
  const key = createHash("sha1").update(fallback).update("\0").update(markdown).digest("base64");
  const hit = cache.get(key);
  if (hit) return hit;
  const value = build(markdown, fallback);
  cache.set(key, value);
  return value;
}

// ─── Decorators for client components ────────────────────────────────────────

type RichSourceItem = {
  prompt: string;
  options?: { index: number; text: string }[];
  /** predict_output learner view: the program only (the output is never part of it). */
  predict?: { language: CodeLang; program: string };
};

/** Pre-renders a question's learner-visible text. Call only on learner views. */
export function richItem(item: RichSourceItem, opts: RichOptions = {}): ItemRich {
  return {
    prompt: toRichText(item.prompt, opts),
    ...(item.options ? { options: item.options.map((o) => toRichText(o.text, opts)) } : {}),
    ...(item.predict ? { program: codeRichText(item.predict.program, item.predict.language) } : {}),
  };
}

type RichSourceResult = {
  feedback: string;
  response?: object;
  reveal: {
    answer: string;
    rubric: { full?: string | null };
    misconceptionForChosen?: { statement: string; correction: string | null };
    solution?: string;
  };
};

const codeCache = new Lru<string, RichText>(CACHE_SIZE);

/** A whole string as one highlighted code block (no markdown parsing: code may contain fences). */
export function codeRichText(code: string, lang: CodeLang): RichText {
  const key = createHash("sha1").update(lang).update("\0").update(code).digest("base64");
  const hit = codeCache.get(key);
  if (hit) return hit;
  const value: RichText = { blocks: [{ kind: "code", lang, lines: highlightCode(code, lang) }] };
  codeCache.set(key, value);
  return value;
}

/**
 * Pre-renders a graded attempt's feedback and reveal. Only ever called after an attempt.
 * `codeLang` is the challenge's language for the solution and the learner's code; it falls back
 * to the topic language (`fallbackLang`), which the contract keeps equal to it.
 */
export function richResult(
  result: RichSourceResult,
  opts: RichOptions & { codeLang?: CodeLang } = {},
): ResultRich {
  const m = result.reveal.misconceptionForChosen;
  const codeLang = opts.codeLang ?? opts.fallbackLang ?? "text";
  const learnerCode =
    result.response && "code" in result.response && typeof result.response.code === "string"
      ? result.response.code
      : null;
  return {
    ...(result.reveal.solution ? { solution: codeRichText(result.reveal.solution, codeLang) } : {}),
    ...(learnerCode !== null ? { code: codeRichText(learnerCode, codeLang) } : {}),
    feedback: toRichText(result.feedback, opts),
    answer: toRichText(result.reveal.answer, opts),
    rubricFull: result.reveal.rubric.full ? toRichText(result.reveal.rubric.full, opts) : null,
    misconception: m
      ? {
          statement: toRichText(m.statement, opts),
          correction: m.correction ? toRichText(m.correction, opts) : null,
        }
      : null,
  };
}

/** Learner items (quiz or practice set) with their prompt, options and past attempts rendered. */
export function richLearnerItems(items: LearnerItem[], opts: RichOptions = {}): RichLearnerItem[] {
  return items.map((item) => ({
    ...item,
    rich: richItem(item, opts),
    attempts: item.attempts.map((a) => ({
      ...a,
      rich: richResult(a, { ...opts, ...(item.code ? { codeLang: item.code.language } : {}) }),
    })),
  }));
}
