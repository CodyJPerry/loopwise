// Service layer: mastery.
// Applies graded attempts to concept_mastery (via the learner-defined computeMastery) and reads
// the per-topic mastery list for the UI.
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, type Db } from "@/server/db/client";
import { conceptMastery, concepts } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { getConfig } from "@/config";
import { atLeast } from "@/server/progress/rules";
import { computeMastery } from "@/server/mastery/compute";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The score at which an answer counts as a pass. For concepts not yet in review, `reps` counts consecutive passes. */
export const PASSING_SCORE = 0.7;

/** Guards the database against a computeMastery result outside 0..1 or not a number. */
export function sanitizeMastery(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    console.warn(`[mastery] computeMastery returned ${value}; using the attempt score instead`);
    return Math.min(1, Math.max(0, fallback));
  }
  return Math.min(1, Math.max(0, value));
}

/**
 * Updates mastery for each concept after one graded attempt. Run inside the transaction that
 * saves the attempt; rows are locked so two quick answers cannot lose an update.
 */
export async function applyAttemptToMastery(
  tx: Tx | Db,
  conceptIds: readonly string[],
  attemptScore: number,
  now: Date = new Date(),
): Promise<void> {
  const ids = [...new Set(conceptIds)];
  if (ids.length === 0) return;
  const existing = await tx
    .select()
    .from(conceptMastery)
    .where(inArray(conceptMastery.conceptId, ids))
    .for("update");
  const byConcept = new Map(existing.map((row) => [row.conceptId, row]));
  const passed = atLeast(attemptScore, PASSING_SCORE);
  const clearsNeedsWork = atLeast(attemptScore, getConfig().mastery.scoreThreshold);

  for (const conceptId of ids) {
    const previous = byConcept.get(conceptId);
    const score = sanitizeMastery(
      computeMastery(
        previous ? { score: previous.score, attempts: previous.attempts } : null,
        attemptScore,
      ),
      attemptScore,
    );
    // Once a concept is enrolled in spaced review, `reps` and `last_reviewed_at` belong to its FSRS
    // schedule and only review answers move them (services/review.ts). Practice answers still
    // update the score. See docs/DECISIONS.md.
    const enrolled = previous?.enrolledAt != null;
    const values = {
      score,
      attempts: (previous?.attempts ?? 0) + 1,
      ...(enrolled ? {} : { reps: passed ? (previous?.reps ?? 0) + 1 : 0, lastReviewedAt: now }),
      // A strong answer ends "needs work", from practice, a refresher set or review alike.
      ...(previous?.needsWorkSince && clearsNeedsWork ? { needsWorkSince: null } : {}),
    };
    await tx
      .insert(conceptMastery)
      .values({ conceptId, ...values })
      .onConflictDoUpdate({ target: conceptMastery.conceptId, set: values });
  }
}

export type ConceptMasteryView = {
  conceptId: string;
  slug: string;
  name: string;
  /** null when the concept has never been attempted. */
  score: number | null;
  attempts: number;
  lastReviewedAt: Date | null;
};

/** Concepts weakest to strongest; never-attempted concepts last (score null), by name. */
export async function getTopicMastery(
  topicId: string,
  db: Db = defaultDb,
): Promise<ConceptMasteryView[]> {
  if (!z.uuid().safeParse(topicId).success)
    throw new ServiceError("That topic does not exist.", "not_found");
  const rows = await db
    .select({
      conceptId: concepts.id,
      slug: concepts.slug,
      name: concepts.name,
      score: conceptMastery.score,
      attempts: conceptMastery.attempts,
      lastReviewedAt: conceptMastery.lastReviewedAt,
    })
    .from(concepts)
    .leftJoin(conceptMastery, eq(conceptMastery.conceptId, concepts.id))
    .where(eq(concepts.topicId, topicId))
    .orderBy(asc(concepts.name));
  return rows
    .map((r) => ({
      ...r,
      score: r.score ?? null,
      attempts: r.attempts ?? 0,
      lastReviewedAt: r.lastReviewedAt ?? null,
    }))
    .toSorted((a, b) => {
      if (a.score === null || b.score === null)
        return a.score === null ? (b.score === null ? 0 : 1) : -1;
      return a.score - b.score || a.name.localeCompare(b.name);
    });
}
