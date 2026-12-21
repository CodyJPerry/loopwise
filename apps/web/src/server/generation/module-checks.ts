// Semantic checks for the mastery-gate stages that the contracts package does not cover, because
// they depend on app state (the "already seen" list, depth counts, target concepts). Pure
// functions returning retry-ready error strings, like packages/contracts/src/semantic.ts.
import { ASSESSMENT_MIX, type CodeLanguage, type Quiz, type QuizItem } from "contracts";
import type { Depth } from "./context";

// ─── Already seen ────────────────────────────────────────────────────────────

/** Two prompts sharing this fraction of their words count as the same question reworded. */
export const SEEN_SIMILARITY_LIMIT = 0.8;
/** Below this many distinct words, only an exact (normalized) match counts. */
const MIN_WORDS_FOR_SIMILARITY = 6;

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim();

const wordSet = (text: string) => new Set(normalize(text).split(" ").filter(Boolean));

/** Jaccard similarity of the two prompts' word sets (0..1). */
export function promptSimilarity(a: string, b: string): number {
  const wa = wordSet(a);
  const wb = wordSet(b);
  if (wa.size === 0 && wb.size === 0) return 1;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / (wa.size + wb.size - shared);
}

function isRepeat(prompt: string, seen: string): boolean {
  if (normalize(prompt) === normalize(seen)) return true;
  const words = Math.min(wordSet(prompt).size, wordSet(seen).size);
  return (
    words >= MIN_WORDS_FOR_SIMILARITY && promptSimilarity(prompt, seen) >= SEEN_SIMILARITY_LIMIT
  );
}

/**
 * What makes a question "the same question" for the seen checks. A predict_output item's prompt is
 * often just "What does this program print?", so its program is part of its identity: two items
 * with that prompt and different programs are different questions.
 */
export function questionText(item: Pick<QuizItem, "kind" | "prompt" | "predict">): string {
  return item.kind === "predict_output" && item.predict
    ? `${item.prompt}\n${item.predict.program}`
    : item.prompt;
}

/**
 * No item may repeat or lightly reword a prompt the learner has already seen, and items may not
 * repeat each other. Catches copies and near-copies; a genuinely new angle on the same idea passes.
 */
export function checkNotSeen(items: readonly QuizItem[], seen: readonly string[]): string[] {
  const errors: string[] = [];
  for (const [i, item] of items.entries()) {
    const text = questionText(item);
    const match = seen.find((s) => isRepeat(text, s));
    if (match) {
      errors.push(
        `quiz item '${item.id}' repeats an already-seen question ("${match.slice(0, 80)}"); ask about the idea from a new angle with a new example`,
      );
    }
    const twin = items.slice(0, i).find((other) => isRepeat(text, questionText(other)));
    if (twin) {
      errors.push(
        `quiz items '${twin.id}' and '${item.id}' ask the same question; make them different`,
      );
    }
  }
  return errors;
}

// ─── Assessment ──────────────────────────────────────────────────────────────

/** Items per assessment: skim 1 per concept (at least 4), learn 2 per concept, master 3. */
export function assessmentItemCount(depth: Depth, conceptCount: number): number {
  switch (depth) {
    case "skim":
      return Math.max(4, conceptCount);
    case "learn":
      return 2 * conceptCount;
    case "master":
      return 3 * conceptCount;
  }
}

/** Accepted range: the target count up to a little over, so a near miss does not cost a retry. */
export function assessmentCountRange(
  depth: Depth,
  conceptCount: number,
): { min: number; max: number } {
  const min = assessmentItemCount(depth, conceptCount);
  return { min, max: min + Math.max(2, Math.ceil(min / 2)) };
}

export function checkAssessmentCount(quiz: Quiz, depth: Depth, conceptCount: number): string[] {
  const { min, max } = assessmentCountRange(depth, conceptCount);
  const n = quiz.items.length;
  return n < min || n > max
    ? [
        `the assessment needs ${min} items (at most ${max}) for ${conceptCount} concepts at depth '${depth}' but has ${n}`,
      ]
    : [];
}

/** Plain-language summary of the assessment's shape, for the study guide and assessment prompts. */
export function assessmentShapeText(depth: Depth, conceptCount: number): string {
  const n = assessmentItemCount(depth, conceptCount);
  const written = Math.round(ASSESSMENT_MIX.minWrittenShare * 100);
  const mc = Math.round(ASSESSMENT_MIX.maxMultipleChoiceShare * 100);
  return `about ${n} questions covering every module concept; at least ${written}% short answer or explain-why, at most ${mc}% multiple choice, the rest predict or apply on new cases.`;
}

// ─── Targeted practice ───────────────────────────────────────────────────────

export const TARGETED_ITEMS_PER_CONCEPT = 3;

/**
 * Every target concept gets at least TARGETED_ITEMS_PER_CONCEPT items and at least one explain_why
 * item (the "explain it in your own words" element of a prescription). `checkQuiz` with the target
 * slugs already rejects items about any other concept.
 */
export function checkTargetedPractice(quiz: Quiz, targetSlugs: readonly string[]): string[] {
  const errors: string[] = [];
  for (const slug of targetSlugs) {
    const covering = quiz.items.filter((i) => i.concepts.includes(slug));
    if (covering.length < TARGETED_ITEMS_PER_CONCEPT) {
      errors.push(
        `target concept '${slug}' has ${covering.length} items; it needs at least ${TARGETED_ITEMS_PER_CONCEPT}`,
      );
    }
    if (!covering.some((i) => i.kind === "explain_why")) {
      errors.push(`target concept '${slug}' needs at least one explain_why item`);
    }
  }
  return errors;
}

/**
 * On a code topic a targeted set holds at least one predict_output or code_challenge item (either
 * one). The two kinds share the requirement, so a 3-item set (explain_why, a choice item and one
 * more) can satisfy it.
 */
export function checkTargetedCodeItem(quiz: Quiz, language: CodeLanguage | null): string[] {
  if (!language) return [];
  const hasCodeItem = quiz.items.some(
    (i) => i.kind === "code_challenge" || i.kind === "predict_output",
  );
  return hasCodeItem
    ? []
    : [
        `this is a ${language} topic, so include at least one predict_output or code_challenge item`,
      ];
}
