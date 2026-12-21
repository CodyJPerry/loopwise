// Client-safe quiz helpers. Types are imported type-only, so no server code (and no answers)
// reaches the client bundle through this file.
import type { AttemptResult } from "@/server/services/attempts";
import type { ItemRich, ResultRich } from "@/lib/rich-text";
import type { LearnerItem } from "@/server/services/quizzes";

/** Mirrors ANSWER_MAX in server/services/attempts.ts, which cannot be imported client-side. */
export const ANSWER_MAX = 4000;
/** Mirrors PASSING_SCORE in server/services/mastery.ts. */
export const PASSING_SCORE = 0.7;

export type ScoreBand = { label: string; tone: "ready" | "busy" | "action" | "failed" };

export function scoreBand(score: number): ScoreBand {
  if (score >= 0.85) return { label: "Solid", tone: "ready" };
  if (score >= PASSING_SCORE) return { label: "Mostly there", tone: "busy" };
  if (score >= 0.4) return { label: "Partly", tone: "action" };
  return { label: "Not Yet", tone: "failed" };
}

export const TONE_TEXT: Record<ScoreBand["tone"], string> = {
  ready: "text-status-ready",
  busy: "text-status-busy",
  action: "text-status-action",
  failed: "text-status-failed",
};

export const TONE_BG: Record<ScoreBand["tone"], string> = {
  ready: "bg-status-ready",
  busy: "bg-status-busy",
  action: "bg-status-action",
  failed: "bg-status-failed",
};

export function percent(score: number): number {
  return Math.round(score * 100);
}

export function latest<T extends AttemptResult>(results: readonly T[] | undefined): T | undefined {
  return results?.at(-1);
}

/** First question without an answer, or null when every question has one. */
export function firstUnanswered(
  items: readonly Pick<LearnerItem, "activityId">[],
  results: ReadonlyMap<string, readonly AttemptResult[]>,
): number | null {
  const index = items.findIndex((item) => !results.get(item.activityId)?.length);
  return index === -1 ? null : index;
}

export type ConceptSummary = {
  slug: string;
  name: string;
  /** Mean of the latest score on each answered question covering the concept. */
  score: number | null;
  answered: number;
  total: number;
};

/** Per-concept roll-up for the end of the quiz, weakest first, unanswered last. */
export function summarizeByConcept(
  items: readonly Pick<LearnerItem, "activityId" | "conceptNames">[],
  results: ReadonlyMap<string, readonly AttemptResult[]>,
): ConceptSummary[] {
  const byConcept = new Map<string, { name: string; scores: number[]; total: number }>();
  for (const item of items) {
    const last = latest(results.get(item.activityId));
    for (const { slug, name } of item.conceptNames) {
      const entry = byConcept.get(slug) ?? { name, scores: [], total: 0 };
      entry.total += 1;
      if (last) entry.scores.push(last.score);
      byConcept.set(slug, entry);
    }
  }
  return [...byConcept.entries()]
    .map(([slug, { name, scores, total }]) => ({
      slug,
      name,
      score: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
      answered: scores.length,
      total,
    }))
    .toSorted((a, b) => {
      if (a.score === null || b.score === null)
        return a.score === null ? (b.score === null ? 0 : 1) : -1;
      return a.score - b.score || a.name.localeCompare(b.name);
    });
}

/**
 * What a question form or a result needs from an item: everything except the attempt history,
 * so practice quiz items and assessment items both fit.
 */
export type QuestionItem = Omit<LearnerItem, "attempts"> & { rich: ItemRich };

/** A graded attempt with its feedback and reveal pre-rendered on the server. */
export type RichAttemptResult = AttemptResult & { rich: ResultRich };

/** What the quiz runner receives: a learner item plus pre-rendered text for it and its attempts. */
export type RichLearnerItem = QuestionItem & { attempts: RichAttemptResult[] };

export const KIND_LABEL: Record<LearnerItem["kind"], string> = {
  short_answer: "Short answer",
  explain_why: "Explain why",
  multiple_choice: "Multiple choice",
  multi_select: "Select all",
  predict: "Predict",
  apply: "Apply",
  code_challenge: "Code challenge",
  predict_output: "Predict the output",
};

/** 0.75 -> "75%". */
export const percentLabel = (score: number): string => `${percent(score)}%`;
