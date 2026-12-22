// Mastery evidence from a ready project review. Called inside the transaction that stores the
// review, so a review and its evidence land together or not at all.
//
// What it does: scores each concept the brief tagged (required stories only, see
// `storyConceptScores`) and passes each mean to `applyAttemptToMastery`, exactly like a practice
// answer: the score moves by `computeMastery`, and for an enrolled concept `reps`,
// `last_reviewed_at` and every FSRS field stay untouched.
//
// What it never does: write `attempts`, change the Met verdict or a module state, or satisfy the
// written-answer or min-days rules. Project evidence raises scores; it does not unlock anything.
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { ProjectBrief, ProjectReview } from "contracts";
import { storyConceptScores } from "@/lib/project-evidence";
import type { Db } from "@/server/db/client";
import { concepts, courseProjects, projectSubmissions } from "@/server/db/schema";
import { applyAttemptToMastery } from "./mastery";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type EvidenceOutcome =
  | { applied: true; concepts: number }
  | { applied: false; reason: "already_applied" | "same_commit" | "no_review" };

/**
 * Applies the evidence of one ready submission once. Idempotent: the submission row is locked and
 * `evidence_applied_at` is written in the same transaction, so a second call (a duplicate job, a
 * retried handler) does nothing. A later review of a commit that already produced evidence
 * records `evidence_skipped = 'same_commit'` instead of counting the same work twice.
 */
export async function applyReviewEvidence(
  tx: Tx,
  submissionId: string,
  now: Date,
): Promise<EvidenceOutcome> {
  const [submission] = await tx
    .select({
      id: projectSubmissions.id,
      projectId: projectSubmissions.projectId,
      commitSha: projectSubmissions.commitSha,
      review: projectSubmissions.review,
      evidenceAppliedAt: projectSubmissions.evidenceAppliedAt,
    })
    .from(projectSubmissions)
    .where(and(eq(projectSubmissions.id, submissionId), eq(projectSubmissions.status, "ready")))
    .for("update");
  if (!submission?.review) return { applied: false, reason: "no_review" };
  if (submission.evidenceAppliedAt) return { applied: false, reason: "already_applied" };

  const [project] = await tx
    .select({ brief: courseProjects.brief, conceptKeys: courseProjects.conceptKeys })
    .from(courseProjects)
    .where(eq(courseProjects.id, submission.projectId));

  if (submission.commitSha && (await evidenceAlreadyFromCommit(tx, submission))) {
    await markEvidence(tx, submissionId, now, 0, "same_commit");
    return { applied: false, reason: "same_commit" };
  }

  const scores = scoreReview(
    project?.brief ?? null,
    submission.review,
    project?.conceptKeys ?? null,
  );
  // A concept deleted since the brief was written is dropped, not an error.
  const existing = scores.length
    ? await tx
        .select({ id: concepts.id })
        .from(concepts)
        .where(
          inArray(
            concepts.id,
            scores.map((s) => s.conceptId),
          ),
        )
    : [];
  const alive = new Set(existing.map((c) => c.id));
  const kept = scores.filter((s) => alive.has(s.conceptId));
  for (const { conceptId, score } of kept) {
    await applyAttemptToMastery(tx, [conceptId], score, now);
  }
  await markEvidence(tx, submissionId, now, kept.length, null);
  return { applied: true, concepts: kept.length };
}

function scoreReview(
  brief: ProjectBrief | null,
  review: ProjectReview,
  conceptKeys: Record<string, string> | null,
) {
  if (!brief) return [];
  return storyConceptScores(brief.user_stories, review.stories, conceptKeys);
}

/** Another submission of this project already wrote evidence for the same commit. */
async function evidenceAlreadyFromCommit(
  tx: Tx,
  submission: { id: string; projectId: string; commitSha: string | null },
): Promise<boolean> {
  const [other] = await tx
    .select({ id: projectSubmissions.id })
    .from(projectSubmissions)
    .where(
      and(
        eq(projectSubmissions.projectId, submission.projectId),
        eq(projectSubmissions.commitSha, submission.commitSha!),
        ne(projectSubmissions.id, submission.id),
        sql`${projectSubmissions.evidenceAppliedAt} is not null`,
        sql`${projectSubmissions.evidenceSkipped} is null`,
        sql`coalesce(${projectSubmissions.evidenceConcepts}, 0) > 0`,
      ),
    )
    .limit(1);
  return Boolean(other);
}

async function markEvidence(
  tx: Tx,
  submissionId: string,
  now: Date,
  conceptCount: number,
  skipped: "same_commit" | null,
): Promise<void> {
  await tx
    .update(projectSubmissions)
    .set({ evidenceAppliedAt: now, evidenceConcepts: conceptCount, evidenceSkipped: skipped })
    .where(eq(projectSubmissions.id, submissionId));
}
