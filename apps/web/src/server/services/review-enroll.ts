// Enrolls concepts in spaced review. A concept joins the schedule when its module is mastered:
// inside the assessment hand-in transaction (enrollPassedModule), or later for modules that were
// mastered before spaced review existed (enrollMasteredModules, run by the worker's startup sweep).
// Enrolling is idempotent: a concept that is already enrolled is never touched again.
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getConfig } from "@/config";
import type { Db } from "@/server/db/client";
import { conceptMastery, concepts, moduleConcepts, pathModules } from "@/server/db/schema";
import { enrollConcept } from "@/server/review/schedule";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type Enrollment = {
  conceptId: string;
  /** Seeds the first FSRS rating. */
  score: number;
  /** When the learner last showed this knowledge; the first interval counts from here. */
  reviewedAt: Date;
};

/** Writes the first schedule for each concept that is not enrolled yet. Returns how many joined. */
async function enrollConcepts(db: Db | Tx, items: Enrollment[], enrolledAt: Date): Promise<number> {
  if (items.length === 0) return 0;
  const params = getConfig().fsrs;
  let enrolled = 0;
  for (const item of items) {
    const schedule = await enrollConcept(item.score, item.reviewedAt, params);
    const values = {
      stability: schedule.stability,
      difficulty: schedule.difficulty,
      dueAt: schedule.dueAt,
      fsrsState: schedule.fsrsState,
      lapses: schedule.lapses,
      reps: schedule.reps,
      lastReviewedAt: item.reviewedAt,
      enrolledAt,
      reviewMisses: 0,
    };
    // `where enrolled_at is null` makes this a no-op for a concept another pass already enrolled.
    const rows = await db
      .insert(conceptMastery)
      .values({ conceptId: item.conceptId, score: item.score, ...values })
      .onConflictDoUpdate({
        target: conceptMastery.conceptId,
        set: values,
        setWhere: isNull(conceptMastery.enrolledAt),
      })
      .returning({ conceptId: conceptMastery.conceptId });
    enrolled += rows.length;
  }
  return enrolled;
}

/**
 * Enrolls every concept of a module that was just passed. `meanBySlug` holds each concept's mean in
 * that assessment, which seeds its first rating. Call inside the transaction that sets mastered_at.
 */
export async function enrollPassedModule(
  tx: Tx,
  moduleId: string,
  meanBySlug: ReadonlyMap<string, number>,
  now: Date,
): Promise<number> {
  const rows = await tx
    .select({ conceptId: concepts.id, slug: concepts.slug, score: conceptMastery.score })
    .from(moduleConcepts)
    .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
    .leftJoin(conceptMastery, eq(conceptMastery.conceptId, concepts.id))
    .where(eq(moduleConcepts.moduleId, moduleId));
  const items = [...new Map(rows.map((r) => [r.conceptId, r])).values()].map((r) => ({
    conceptId: r.conceptId,
    // A passed assessment covers its module's concepts; fall back to the stored score otherwise.
    score: meanBySlug.get(r.slug) ?? r.score ?? getConfig().assessment.passMean,
    reviewedAt: now,
  }));
  return enrollConcepts(tx, items, now);
}

/**
 * Enrolls concepts of already-mastered modules that have no schedule yet, seeding each from its
 * stored score and last answer. Idempotent: a second run finds nothing to do. `topicId` limits the
 * run to one topic (tests use it so they cannot touch another file's fixtures); the worker sweep
 * passes nothing and covers every topic.
 */
export async function enrollMasteredModules(
  db: Db,
  clock: () => Date = () => new Date(),
  options: { topicId?: string } = {},
) {
  const now = clock();
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        conceptId: concepts.id,
        score: conceptMastery.score,
        lastReviewedAt: conceptMastery.lastReviewedAt,
        masteredAt: pathModules.masteredAt,
      })
      .from(pathModules)
      .innerJoin(moduleConcepts, eq(moduleConcepts.moduleId, pathModules.id))
      .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
      .leftJoin(conceptMastery, eq(conceptMastery.conceptId, concepts.id))
      .where(
        and(
          isNotNull(pathModules.masteredAt),
          isNull(conceptMastery.enrolledAt),
          options.topicId ? eq(concepts.topicId, options.topicId) : undefined,
        ),
      );
    const items = [...new Map(rows.map((r) => [r.conceptId, r])).values()].map((r) => ({
      conceptId: r.conceptId,
      // A mastered module passed its assessment, so a missing row means "passed", not "forgot".
      score: r.score ?? getConfig().assessment.passMean,
      reviewedAt: r.lastReviewedAt ?? r.masteredAt ?? now,
    }));
    return enrollConcepts(tx, items, now);
  });
}

/** Which of these concepts are enrolled (used by tests and the heatmap). */
export async function enrolledConceptIds(db: Db, conceptIds: string[]): Promise<Set<string>> {
  if (conceptIds.length === 0) return new Set();
  const rows = await db
    .select({ id: conceptMastery.conceptId })
    .from(conceptMastery)
    .where(
      and(inArray(conceptMastery.conceptId, conceptIds), isNotNull(conceptMastery.enrolledAt)),
    );
  return new Set(rows.map((r) => r.id));
}
