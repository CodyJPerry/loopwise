// Service layer: the language of the code a topic teaches.
// Deterministic detection (no model call) from fenced code in the topic's chunks, a user override,
// and the read helper other modules use. A topic with no language gets no code challenges.
import type { CodeLanguage } from "contracts";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, type Db } from "@/server/db/client";
import { learningTopics, sourceChunks, sources } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";

export const CODE_LANGUAGES = [
  "javascript",
  "typescript",
  "python",
] as const satisfies readonly CodeLanguage[];

/** What the Edit topic select sends: auto-detect, no code, or a language. */
export const codeLanguageChoiceSchema = z.enum(["auto", "none", ...CODE_LANGUAGES]);
export type CodeLanguageChoice = z.infer<typeof codeLanguageChoiceSchema>;

// ─── Detection (pure) ────────────────────────────────────────────────────────

const FENCE_TAGS: Record<string, CodeLanguage> = {
  js: "javascript",
  javascript: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  node: "javascript",
  ts: "typescript",
  typescript: "typescript",
  tsx: "typescript",
  mts: "typescript",
  py: "python",
  python: "python",
  python3: "python",
  py3: "python",
};

/** A tagged fence is strong evidence; a keyword hit in an untagged fence is weak evidence. */
const TAGGED_WEIGHT = 3;
/** Minimum evidence to name a language, and how far ahead of the runner-up it must be. */
const MIN_SCORE = 3;
const LEAD_RATIO = 2;

type Fence = { tag: string; body: string };

/** Fenced code blocks (``` or ~~~) with their info string; an unclosed fence runs to the end. */
export function extractFences(markdown: string): Fence[] {
  const fences: Fence[] = [];
  const lines = markdown.split("\n");
  let open: { marker: string; tag: string; body: string[] } | null = null;
  for (const line of lines) {
    const match = /^\s{0,3}(`{3,}|~{3,})\s*([^`\s]*)/u.exec(line);
    if (open) {
      if (
        match &&
        match[1]!.startsWith(open.marker[0]!) &&
        match[1]!.length >= open.marker.length &&
        !match[2]
      ) {
        fences.push({ tag: open.tag, body: open.body.join("\n") });
        open = null;
      } else {
        open.body.push(line);
      }
    } else if (match) {
      open = { marker: match[1]!, tag: (match[2] ?? "").toLowerCase(), body: [] };
    }
  }
  if (open) fences.push({ tag: open.tag, body: open.body.join("\n") });
  return fences;
}

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/** Keyword evidence in one untagged code block, per language. */
function keywordScores(body: string): Record<CodeLanguage, number> {
  const python =
    count(body, /^\s*def\s+\w+\s*\(.*\)\s*(->\s*[^:]+)?:\s*$/gmu) * 2 +
    count(body, /^\s*(from\s+[\w.]+\s+)?import\s+[\w.*, ]+\s*$/gmu) +
    count(body, /\bprint\(/gu) +
    count(body, /^\s*(elif\b|else:|try:|except\b)/gmu) +
    count(body, /^\s*(if|for|while|class)\b[^\n{;]*:\s*$/gmu) +
    count(body, /\b(None|True|False)\b/gu) +
    count(body, /\bself\b/gu);
  const javascript =
    count(body, /\b(const|let)\s+[\w{[]/gu) +
    count(body, /=>/gu) +
    count(body, /\bfunction\b/gu) * 2 +
    count(body, /console\.(log|error|info)\(/gu) * 2 +
    count(body, /===|!==/gu) +
    count(body, /\bimport\s+.+\s+from\s+['"]/gu) +
    count(body, /\bnew\s+Promise\b|\basync\b|\bawait\b/gu);
  const typescript =
    count(body, /^\s*(export\s+)?(interface|type)\s+\w+/gmu) * 2 +
    count(body, /[\w)\]]\s*:\s*(string|number|boolean|void|unknown|any|never)\b/gu) +
    count(body, /\bas\s+(const|string|number|unknown)\b/gu) +
    count(body, /<\w+(\s*,\s*\w+)*>\s*\(/gu);
  return { javascript, typescript, python };
}

export type LanguageDetection = {
  language: CodeLanguage | null;
  scores: Record<CodeLanguage, number>;
};

/**
 * Picks the topic's code language from its chunk texts, or null when the evidence is thin or
 * ambiguous.
 *  1. Count fence tags (js, ts, py and their aliases).
 *  2. Untagged fences score on keywords (`def`, `print(`, `const`, `=>`, `console.log`, ...).
 *  3. A language needs a minimum score and a clear lead over the runner-up, else null.
 * TypeScript is also valid JavaScript syntax, so TS-only markers (types, interfaces) are what
 * move a topic to TypeScript; tagged `ts` counts directly.
 */
export function detectCodeLanguage(chunkTexts: readonly string[]): LanguageDetection {
  const scores: Record<CodeLanguage, number> = { javascript: 0, typescript: 0, python: 0 };
  for (const text of chunkTexts) {
    for (const fence of extractFences(text)) {
      const tagged = FENCE_TAGS[fence.tag];
      if (tagged) {
        scores[tagged] += TAGGED_WEIGHT;
        continue;
      }
      if (fence.tag !== "") continue; // bash, json, html, sql and so on say nothing about the language
      const found = keywordScores(fence.body);
      scores.javascript += found.javascript;
      scores.python += found.python;
      scores.typescript += found.typescript;
    }
  }
  // Untagged TypeScript shows up as JavaScript keywords plus type markers; fold the markers in.
  const typescriptTotal = scores.typescript;
  const ranked = (Object.entries(scores) as [CodeLanguage, number][]).sort((a, b) => b[1] - a[1]);
  const [top, runnerUp] = ranked;
  if (!top || top[1] < MIN_SCORE) return { language: null, scores };
  if (runnerUp && runnerUp[1] * LEAD_RATIO > top[1]) {
    // JavaScript and TypeScript overlap: TS-only evidence next to JS keywords means TypeScript.
    const pair = new Set([top[0], runnerUp[0]]);
    if (pair.has("javascript") && pair.has("typescript") && typescriptTotal >= MIN_SCORE) {
      return { language: "typescript", scores };
    }
    return { language: null, scores };
  }
  return { language: top[0], scores };
}

// ─── Storage ─────────────────────────────────────────────────────────────────

const topicIdSchema = z.uuid();

function requireTopicId(id: string): string {
  if (!topicIdSchema.safeParse(id).success) {
    throw new ServiceError("That topic does not exist.", "not_found");
  }
  return id;
}

/** The topic's code language, or null when it has none (or the topic is missing). */
export async function getTopicCodeLanguage(
  topicId: string,
  db: Db = defaultDb,
): Promise<CodeLanguage | null> {
  if (!topicIdSchema.safeParse(topicId).success) return null;
  const [row] = await db
    .select({ codeLanguage: learningTopics.codeLanguage })
    .from(learningTopics)
    .where(eq(learningTopics.id, topicId));
  return row?.codeLanguage ?? null;
}

/**
 * Runs detection over every ready chunk of the topic and stores the result with source
 * "detected". A topic whose language the user chose is never touched. Returns the stored value.
 */
export async function detectAndStoreCodeLanguage(
  topicId: string,
  db: Db = defaultDb,
): Promise<CodeLanguage | null> {
  requireTopicId(topicId);
  const [topic] = await db
    .select({ source: learningTopics.codeLanguageSource, language: learningTopics.codeLanguage })
    .from(learningTopics)
    .where(eq(learningTopics.id, topicId));
  if (!topic) return null;
  if (topic.source === "user") return topic.language ?? null;

  const rows = await db
    .select({ text: sourceChunks.text })
    .from(sourceChunks)
    .innerJoin(sources, eq(sources.id, sourceChunks.sourceId))
    .where(and(eq(sources.topicId, topicId), eq(sources.status, "ready")))
    .orderBy(asc(sourceChunks.sourceId), asc(sourceChunks.position));
  const { language } = detectCodeLanguage(rows.map((r) => r.text));
  await db
    .update(learningTopics)
    .set({ codeLanguage: language, codeLanguageSource: "detected" })
    .where(
      and(
        eq(learningTopics.id, topicId),
        or(
          isNull(learningTopics.codeLanguageSource),
          eq(learningTopics.codeLanguageSource, "detected"),
        ),
      ),
    );
  return language;
}

/**
 * The Edit topic setting. "auto" clears a user choice and detects again; "none" stores no
 * language as a user choice (no challenges); a language is stored as a user choice.
 */
export async function setTopicCodeLanguage(
  topicId: string,
  choice: CodeLanguageChoice,
  db: Db = defaultDb,
): Promise<CodeLanguage | null> {
  requireTopicId(topicId);
  const parsed = codeLanguageChoiceSchema.safeParse(choice);
  if (!parsed.success) throw new ServiceError("Pick a code language from the list.");
  if (parsed.data === "auto") {
    // Already detected: nothing to clear and nothing new to detect (a title-only save lands here).
    const [current] = await db
      .select({ source: learningTopics.codeLanguageSource, language: learningTopics.codeLanguage })
      .from(learningTopics)
      .where(eq(learningTopics.id, topicId));
    if (current?.source === "detected") return current.language ?? null;
    const [reset] = await db
      .update(learningTopics)
      .set({ codeLanguage: null, codeLanguageSource: null })
      .where(eq(learningTopics.id, topicId))
      .returning({ id: learningTopics.id });
    if (!reset) throw new ServiceError("That topic no longer exists.", "not_found");
    return detectAndStoreCodeLanguage(topicId, db);
  }
  const language = parsed.data === "none" ? null : parsed.data;
  const [updated] = await db
    .update(learningTopics)
    .set({ codeLanguage: language, codeLanguageSource: "user" })
    .where(eq(learningTopics.id, topicId))
    .returning({ id: learningTopics.id });
  if (!updated) throw new ServiceError("That topic no longer exists.", "not_found");
  return language;
}

/** Detects the language for every topic that has no user choice and no value yet (backfill). */
export async function backfillCodeLanguages(db: Db = defaultDb): Promise<number> {
  const topics = await db
    .select({ id: learningTopics.id })
    .from(learningTopics)
    .where(isNull(learningTopics.codeLanguageSource));
  for (const topic of topics) await detectAndStoreCodeLanguage(topic.id, db);
  return topics.length;
}
