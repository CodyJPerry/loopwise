// Service layer: spaced review.
//
// A concept joins the review schedule when its module is mastered (services/review-enroll.ts).
// This module reads the queue of what is due, runs review sessions that mostly reuse questions the
// learner already has, moves the FSRS schedule on each review answer, flags a concept "needs work"
// after repeated misses, and builds the topic heatmap.
//
// Forgetting reopens the work, not the gate: path_modules.mastered_at is never touched here and
// decideModuleState is unchanged, so the next module stays open however many concepts need work.
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getConfig } from "@/config";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  conceptMastery,
  concepts,
  learningPaths,
  learningTopics,
  moduleConcepts,
  pathModules,
  practiceSets,
  reviewItems,
  reviewSessions,
} from "@/server/db/schema";
import { practiceActivities } from "@/server/db/scopes";
import { ServiceError } from "@/server/errors";
import { getLlmClient } from "@/server/llm/client";
import type { LlmClient } from "@/server/llm/types";
import {
  isDueToday,
  localDaysBetween,
  scheduleReview,
  startOfLocalDay,
  startOfNextLocalDay,
  enrollConcept,
  type ScheduleState,
} from "@/server/review/schedule";
import {
  estimateMinutes,
  selectReviewItems,
  type ReviewCandidate,
  type ReviewItemKind,
  type Selection,
} from "@/server/review/select";
import { enqueueGenerationJob, type JobEnqueuer } from "./assessment-jobs";
import { enqueuePracticeSet } from "./assessments";
import {
  gradeAndStoreAttempt,
  toAttemptResult,
  type AttemptDeps,
  type AttemptResult,
  type Reread,
} from "./attempts";
import { atLeast } from "@/server/progress/rules";
import { PASSING_SCORE } from "./mastery";
import { getModuleStateFor, lockedMessage, requireModuleUnlocked } from "./module-progress";
import { toLearnerView, type LearnerItemView } from "./quizzes";
import type { QuizItem } from "contracts";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// ─── Deps ────────────────────────────────────────────────────────────────────

export type ReviewDeps = {
  db: Db;
  clock: () => Date;
  /** Queues generation jobs (refresher and review sets). */
  enqueue: JobEnqueuer;
  /** Grading client and model for written answers. */
  client?: LlmClient;
  model?: string;
  runCode?: AttemptDeps["runCode"];
  gradeExplanation?: AttemptDeps["gradeExplanation"];
};

const defaultDeps = (): ReviewDeps => ({
  db: defaultDb,
  clock: () => new Date(),
  enqueue: enqueueGenerationJob,
});

const uuid = z.uuid();

function requireUuid(id: string, what: string): void {
  if (!uuid.safeParse(id).success) {
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
  }
}

// ─── Enrolled concepts ───────────────────────────────────────────────────────

export type ReviewConcept = {
  conceptId: string;
  slug: string;
  name: string;
  moduleId: string;
  modulePosition: number;
  moduleTitle: string;
  topicId: string;
  topicTitle: string;
  dueAt: Date;
  needsWork: boolean;
  /** Due before today began (counts toward review debt). */
  overdue: boolean;
};

type EnrolledRow = Omit<ReviewConcept, "overdue">;

/** Every enrolled concept with its module and topic, optionally for one topic. */
async function loadEnrolled(db: Db | Tx, topicId?: string): Promise<EnrolledRow[]> {
  const rows = await db
    .select({
      conceptId: concepts.id,
      slug: concepts.slug,
      name: concepts.name,
      moduleId: pathModules.id,
      modulePosition: pathModules.position,
      moduleTitle: pathModules.title,
      topicId: learningTopics.id,
      topicTitle: learningTopics.title,
      dueAt: conceptMastery.dueAt,
      needsWorkSince: conceptMastery.needsWorkSince,
    })
    .from(conceptMastery)
    .innerJoin(concepts, eq(concepts.id, conceptMastery.conceptId))
    .innerJoin(learningTopics, eq(learningTopics.id, concepts.topicId))
    .innerJoin(moduleConcepts, eq(moduleConcepts.conceptId, concepts.id))
    .innerJoin(pathModules, eq(pathModules.id, moduleConcepts.moduleId))
    .where(
      and(
        isNotNull(conceptMastery.enrolledAt),
        isNotNull(conceptMastery.dueAt),
        topicId ? eq(concepts.topicId, topicId) : undefined,
      ),
    )
    .orderBy(asc(pathModules.position), asc(concepts.name));
  const unique = new Map<string, EnrolledRow>();
  for (const r of rows) {
    if (unique.has(r.conceptId)) continue;
    unique.set(r.conceptId, {
      conceptId: r.conceptId,
      slug: r.slug,
      name: r.name,
      moduleId: r.moduleId,
      modulePosition: r.modulePosition,
      moduleTitle: r.moduleTitle,
      topicId: r.topicId,
      topicTitle: r.topicTitle,
      dueAt: r.dueAt!,
      needsWork: r.needsWorkSince !== null,
    });
  }
  return [...unique.values()];
}

/** Needs-work concepts first, then the most overdue. */
function byUrgency(a: EnrolledRow, b: EnrolledRow): number {
  if (a.needsWork !== b.needsWork) return a.needsWork ? -1 : 1;
  return a.dueAt.getTime() - b.dueAt.getTime() || a.name.localeCompare(b.name);
}

// ─── Reusable items ──────────────────────────────────────────────────────────

/** Practice items (initial quiz and practice sets) that cover any of these concepts. */
async function loadCandidates(db: Db | Tx, conceptIds: string[]): Promise<ReviewCandidate[]> {
  if (conceptIds.length === 0) return [];
  const rows = await db
    .select({
      activityId: activities.id,
      kind: sql<string>`${activities.payload}->>'kind'`,
      assessmentId: activities.assessmentId,
      conceptIds: sql<string[]>`array_agg(distinct ${activityConcepts.conceptId})`,
      // Epoch milliseconds: raw timestamps come back as strings through drizzle's driver.
      lastAnsweredMs: sql<
        number | null
      >`(extract(epoch from max(${attempts.createdAt})) * 1000)::float8`,
    })
    .from(activities)
    .innerJoin(activityConcepts, eq(activityConcepts.activityId, activities.id))
    .leftJoin(attempts, eq(attempts.activityId, activities.id))
    .where(and(practiceActivities(), inArray(activityConcepts.conceptId, conceptIds)))
    .groupBy(activities.id);
  return rows.map((r) => ({
    activityId: r.activityId,
    kind: r.kind as ReviewItemKind,
    assessmentId: r.assessmentId,
    conceptIds: r.conceptIds,
    lastAnsweredAt: r.lastAnsweredMs === null ? null : new Date(Number(r.lastAnsweredMs)),
  }));
}

// ─── Queue ───────────────────────────────────────────────────────────────────

export type ReviewQueue = {
  /** Concepts that have joined the schedule (the home panel is hidden when this is 0). */
  enrolledCount: number;
  /** Due by the end of today, needs-work first, capped by the daily limit. */
  due: ReviewConcept[];
  dueCount: number;
  /** Rounded minutes for the items a session would reuse, "about 9 minutes". */
  estimatedMinutes: number;
  /** Due concepts with no reusable question: the "write new review questions" offer. */
  starved: ReviewConcept[];
  /** Review debt: concepts overdue since before today, and concepts that need work. */
  debt: { overdue: number; needsWork: number; total: number };
  /** The soonest review after today, for "Nothing due. Next review Tuesday". */
  nextDueAt: Date | null;
  /** A session already started and not finished. */
  openSessionId: string | null;
  /** Concepts already reviewed today, counted against the daily limit. */
  reviewedToday: number;
};

type QueueInternals = { queue: ReviewQueue; selection: Selection; now: Date };

async function computeQueue(
  db: Db | Tx,
  options: { topicId?: string; clock: () => Date; sessionLimit: number },
): Promise<QueueInternals> {
  const config = getConfig();
  const now = options.clock();
  const tz = config.timezone;
  const enrolled = await loadEnrolled(db, options.topicId);

  const todayStart = startOfLocalDay(now, tz);
  const tomorrow = startOfNextLocalDay(now, tz);
  const withOverdue = (r: EnrolledRow): ReviewConcept => ({
    ...r,
    overdue: r.dueAt.getTime() < todayStart.getTime(),
  });

  const dueToday = enrolled
    .filter((r) => r.dueAt.getTime() < tomorrow.getTime())
    .toSorted(byUrgency);
  const reviewedToday = await countReviewedSince(db, todayStart);
  const allowed = Math.max(0, config.review.dailyLimit - reviewedToday);
  const due = dueToday.slice(0, allowed).map(withOverdue);

  const overdueIds = new Set(
    enrolled.filter((r) => withOverdue(r).overdue).map((r) => r.conceptId),
  );
  const needsWorkIds = new Set(enrolled.filter((r) => r.needsWork).map((r) => r.conceptId));
  const debt = {
    overdue: overdueIds.size,
    needsWork: needsWorkIds.size,
    total: new Set([...overdueIds, ...needsWorkIds]).size,
  };

  const candidates = await loadCandidates(
    db,
    due.map((c) => c.conceptId),
  );
  const selection = selectReviewItems({
    due: due.map((c) => ({ conceptId: c.conceptId })),
    candidates,
    now,
    timezone: tz,
    reuseMinDays: config.review.reuseMinDays,
    limit: options.sessionLimit,
  });
  const byId = new Map(due.map((c) => [c.conceptId, c]));
  const starved = selection.starved.map((id) => byId.get(id)).filter((c) => c !== undefined);

  const later = enrolled
    .filter((r) => r.dueAt.getTime() >= tomorrow.getTime())
    .toSorted((a, b) => a.dueAt.getTime() - b.dueAt.getTime())[0];

  const [open] = await db
    .select({ id: reviewSessions.id })
    .from(reviewSessions)
    .where(isNull(reviewSessions.completedAt))
    .orderBy(desc(reviewSessions.startedAt))
    .limit(1);

  return {
    now,
    selection,
    queue: {
      enrolledCount: enrolled.length,
      due,
      dueCount: due.length,
      estimatedMinutes: estimateMinutes(selection.items.map((i) => i.kind)),
      starved,
      debt,
      nextDueAt: later?.dueAt ?? null,
      openSessionId: open?.id ?? null,
      reviewedToday,
    },
  };
}

/** Distinct concepts with a review answer since `since` (the daily limit counts these). */
async function countReviewedSince(db: Db | Tx, since: Date): Promise<number> {
  const rows = await db
    .selectDistinct({ conceptId: reviewItems.conceptId })
    .from(reviewItems)
    .innerJoin(attempts, eq(attempts.id, reviewItems.attemptId))
    .where(sql`${attempts.createdAt} >= ${since}`);
  return rows.length;
}

export async function getReviewQueue(
  options: { topicId?: string; clock?: () => Date } = {},
  db: Db = defaultDb,
): Promise<ReviewQueue> {
  if (options.topicId) requireUuid(options.topicId, "topic");
  const config = getConfig();
  const { queue } = await computeQueue(db, {
    topicId: options.topicId,
    clock: options.clock ?? (() => new Date()),
    // The estimate covers everything due today, not just one session's worth.
    sessionLimit: config.review.dailyLimit,
  });
  return queue;
}

// ─── Sessions ────────────────────────────────────────────────────────────────

export type ReviewSessionItem = {
  itemId: string;
  position: number;
  concept: { id: string; slug: string; name: string };
  module: { id: string; position: number; title: string };
  topic: { id: string; title: string };
  activityId: string;
  /** Learner view only: never the answer, rubric, correct option or expected output. */
  view: LearnerItemView;
  /** The review answer's result, once answered. */
  result: AttemptResult | null;
};

export type ReviewConceptOutcome = {
  conceptId: string;
  name: string;
  moduleId: string;
  topicId: string;
  /** When the concept comes up next. */
  nextDueAt: Date;
  /** Whole local days until then ("next review in 6 days"). */
  intervalDays: number;
  needsWork: boolean;
  /** Flagged "needs work" during this session. */
  newlyNeedsWork: boolean;
};

export type ReviewSummary = {
  answered: number;
  total: number;
  concepts: ReviewConceptOutcome[];
  newlyNeedsWork: ReviewConceptOutcome[];
};

export type ReviewSessionView = {
  id: string;
  topicId: string | null;
  startedAt: Date;
  completedAt: Date | null;
  total: number;
  answered: number;
  items: ReviewSessionItem[];
  /** Present once the session is complete. */
  summary: ReviewSummary | null;
};

/**
 * Starts a session of up to REVIEW_SESSION_SIZE reused questions for what is due. If one is
 * already open it returns that one.
 */
export async function startReviewSession(
  options: { topicId?: string } = {},
  deps: ReviewDeps = defaultDeps(),
): Promise<{ sessionId: string; resumed: boolean }> {
  const { db } = deps;
  if (options.topicId) requireUuid(options.topicId, "topic");
  const config = getConfig();

  return db.transaction(async (tx) => {
    // One open session at a time, even if two tabs press Start together.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('loopwise-review-session'))`);
    const [open] = await tx
      .select({ id: reviewSessions.id })
      .from(reviewSessions)
      .where(isNull(reviewSessions.completedAt))
      .orderBy(desc(reviewSessions.startedAt))
      .limit(1);
    if (open) return { sessionId: open.id, resumed: true };

    const { queue, selection, now } = await computeQueue(tx, {
      topicId: options.topicId,
      clock: deps.clock,
      sessionLimit: config.review.sessionSize,
    });
    if (queue.dueCount === 0) {
      throw new ServiceError("Nothing is due for review right now.", "conflict");
    }
    if (selection.items.length === 0) {
      throw new ServiceError(
        "No saved questions are ready for what is due. Write new review questions first.",
        "conflict",
      );
    }
    const [session] = await tx
      .insert(reviewSessions)
      .values({
        topicId: options.topicId ?? null,
        startedAt: now,
        plannedCount: selection.items.length,
      })
      .returning({ id: reviewSessions.id });
    await tx.insert(reviewItems).values(
      selection.items.map((item, position) => ({
        sessionId: session!.id,
        conceptId: item.conceptIds[0]!,
        activityId: item.activityId,
        position,
      })),
    );
    return { sessionId: session!.id, resumed: false };
  });
}

export async function getReviewSession(
  sessionId: string,
  deps: Pick<ReviewDeps, "db"> = { db: defaultDb },
): Promise<ReviewSessionView> {
  requireUuid(sessionId, "review session");
  const { db } = deps;
  const [session] = await db.select().from(reviewSessions).where(eq(reviewSessions.id, sessionId));
  if (!session) throw new ServiceError("That review session does not exist.", "not_found");

  const rows = await db
    .select({
      itemId: reviewItems.id,
      position: reviewItems.position,
      attemptId: reviewItems.attemptId,
      activityId: activities.id,
      payload: activities.payload,
      conceptId: concepts.id,
      conceptSlug: concepts.slug,
      conceptName: concepts.name,
      moduleId: pathModules.id,
      modulePosition: pathModules.position,
      moduleTitle: pathModules.title,
      topicId: learningTopics.id,
      topicTitle: learningTopics.title,
    })
    .from(reviewItems)
    .innerJoin(activities, eq(activities.id, reviewItems.activityId))
    .innerJoin(concepts, eq(concepts.id, reviewItems.conceptId))
    .innerJoin(learningTopics, eq(learningTopics.id, concepts.topicId))
    .innerJoin(pathModules, eq(pathModules.id, activities.moduleId))
    .where(eq(reviewItems.sessionId, sessionId))
    .orderBy(asc(reviewItems.position));

  const attemptIds = rows.map((r) => r.attemptId).filter((id) => id !== null);
  const attemptRows = attemptIds.length
    ? await db.select().from(attempts).where(inArray(attempts.id, attemptIds))
    : [];
  const attemptById = new Map(attemptRows.map((a) => [a.id, a]));

  const items: ReviewSessionItem[] = rows.map((r) => {
    const item = r.payload as unknown as QuizItem;
    const attempt = r.attemptId ? attemptById.get(r.attemptId) : undefined;
    return {
      itemId: r.itemId,
      position: r.position,
      concept: { id: r.conceptId, slug: r.conceptSlug, name: r.conceptName },
      module: { id: r.moduleId, position: r.modulePosition, title: r.moduleTitle },
      topic: { id: r.topicId, title: r.topicTitle },
      activityId: r.activityId,
      view: toLearnerView(item),
      result: attempt ? toAttemptResult(attempt, item) : null,
    };
  });
  const answered = items.filter((i) => i.result !== null).length;
  return {
    id: session.id,
    topicId: session.topicId,
    startedAt: session.startedAt,
    completedAt: session.completedAt,
    total: items.length,
    answered,
    items,
    summary: session.completedAt ? await buildSummary(db, session) : null,
  };
}

// ─── Answering ───────────────────────────────────────────────────────────────

/** Items being graded right now in this process, so a double click cannot grade one twice. */
const gradingInFlight = new Set<string>();

export type ReviewAnswer = {
  result: AttemptResult;
  /** The topic of the answered question, for highlighting and revalidation. */
  topicId: string;
  answered: number;
  total: number;
  /** The last item was answered and the session closed. */
  completed: boolean;
  summary: ReviewSummary | null;
};

/**
 * Grades one review answer through gradeAndStoreAttempt. The schedule update, the lapse rule and
 * review_items.attempt_id are written in the same transaction as the attempt and the mastery
 * update. Each item is answered once.
 */
export async function submitReviewAnswer(
  sessionId: string,
  itemId: string,
  response: unknown,
  deps: ReviewDeps = defaultDeps(),
): Promise<ReviewAnswer> {
  const { db } = deps;
  requireUuid(sessionId, "review session");
  requireUuid(itemId, "review question");

  const [item] = await db
    .select({
      id: reviewItems.id,
      sessionId: reviewItems.sessionId,
      conceptId: reviewItems.conceptId,
      activityId: reviewItems.activityId,
      attemptId: reviewItems.attemptId,
      moduleId: activities.moduleId,
      completedAt: reviewSessions.completedAt,
    })
    .from(reviewItems)
    .innerJoin(reviewSessions, eq(reviewSessions.id, reviewItems.sessionId))
    .innerJoin(activities, eq(activities.id, reviewItems.activityId))
    .where(and(eq(reviewItems.id, itemId), eq(reviewItems.sessionId, sessionId)));
  if (!item) throw new ServiceError("That question is not part of this review.", "not_found");
  if (item.completedAt) throw new ServiceError("This review is already finished.", "conflict");
  if (item.attemptId || gradingInFlight.has(itemId)) {
    throw new ServiceError("You have already answered this question.", "conflict");
  }
  await requireModuleUnlocked(item.moduleId, db);

  const params = getConfig();
  let completedNow = false;
  gradingInFlight.add(itemId);
  let result: AttemptResult;
  try {
    result = await gradeAndStoreAttempt(
      item.activityId,
      response,
      {
        db,
        client: deps.client ?? getLlmClient(),
        model: deps.model ?? params.models.grading,
        clock: deps.clock,
        runCode: deps.runCode,
        gradeExplanation: deps.gradeExplanation,
      },
      {
        guard: async (tx) => {
          // Lock the item so two parallel answers (two tabs) save exactly one.
          const [locked] = await tx
            .select({ attemptId: reviewItems.attemptId, completedAt: reviewSessions.completedAt })
            .from(reviewItems)
            .innerJoin(reviewSessions, eq(reviewSessions.id, reviewItems.sessionId))
            .where(eq(reviewItems.id, itemId))
            .for("update", { of: reviewItems });
          if (locked?.completedAt) {
            throw new ServiceError("This review is already finished.", "conflict");
          }
          if (locked?.attemptId) {
            throw new ServiceError("You have already answered this question.", "conflict");
          }
        },
        afterInsert: async (tx, row, context) => {
          await applyReviewToSchedule(tx, {
            primaryConceptId: item.conceptId,
            conceptIds: context.conceptIds,
            score: context.score,
            now: context.now,
          });
          await tx.update(reviewItems).set({ attemptId: row.id }).where(eq(reviewItems.id, itemId));
          const [{ remaining } = { remaining: 0 }] = await tx
            .select({ remaining: sql<number>`count(*)::int` })
            .from(reviewItems)
            .where(and(eq(reviewItems.sessionId, sessionId), isNull(reviewItems.attemptId)));
          if (remaining === 0) {
            await tx
              .update(reviewSessions)
              .set({ completedAt: context.now })
              .where(eq(reviewSessions.id, sessionId));
            completedNow = true;
          }
        },
      },
    );
  } finally {
    gradingInFlight.delete(itemId);
  }

  const progress = await sessionProgress(db, sessionId);
  const [topic] = await db
    .select({ topicId: concepts.topicId })
    .from(concepts)
    .where(eq(concepts.id, item.conceptId));
  return {
    result,
    topicId: topic!.topicId,
    ...progress,
    completed: completedNow,
    summary: completedNow ? await loadSummary(db, sessionId) : null,
  };
}

async function sessionProgress(db: Db, sessionId: string) {
  const rows = await db
    .select({ attemptId: reviewItems.attemptId })
    .from(reviewItems)
    .where(eq(reviewItems.sessionId, sessionId));
  return { total: rows.length, answered: rows.filter((r) => r.attemptId !== null).length };
}

/**
 * Moves the FSRS schedule for every enrolled concept this answer covers, applies the lapse rule
 * and counts consecutive misses. Runs inside the attempt's transaction, after the mastery update
 * (which already cleared "needs work" if the answer scored at the mastery threshold).
 */
async function applyReviewToSchedule(
  tx: Tx,
  input: { primaryConceptId: string; conceptIds: string[]; score: number; now: Date },
): Promise<void> {
  const config = getConfig();
  const ids = [...new Set([input.primaryConceptId, ...input.conceptIds])];
  const rows = await tx
    .select()
    .from(conceptMastery)
    .where(and(inArray(conceptMastery.conceptId, ids), isNotNull(conceptMastery.enrolledAt)))
    .for("update");
  const missed = !atLeast(input.score, PASSING_SCORE);

  for (const row of rows) {
    // The item was chosen for its primary concept. Other concepts it covers are scheduled only if
    // they are due too: answering early is practice, not a review of that concept.
    const dueNow =
      row.conceptId === input.primaryConceptId ||
      (row.dueAt !== null && isDueToday(row.dueAt, input.now, config.timezone));
    if (!dueNow) continue;

    const state = toScheduleState(row);
    const next = state
      ? await scheduleReview(state, input.score, input.now, config.fsrs)
      : await enrollConcept(input.score, input.now, config.fsrs);
    const reviewMisses = missed ? row.reviewMisses + 1 : 0;
    const flag = missed && reviewMisses >= config.review.lapseMisses && row.needsWorkSince === null;
    await tx
      .update(conceptMastery)
      .set({
        stability: next.stability,
        difficulty: next.difficulty,
        dueAt: next.dueAt,
        fsrsState: next.fsrsState,
        lapses: next.lapses,
        reps: next.reps,
        lastReviewedAt: input.now,
        reviewMisses,
        ...(flag ? { needsWorkSince: input.now } : {}),
      })
      .where(eq(conceptMastery.conceptId, row.conceptId));
  }
}

function toScheduleState(row: typeof conceptMastery.$inferSelect): ScheduleState | null {
  if (row.stability === null || row.difficulty === null || row.dueAt === null) return null;
  return {
    stability: row.stability,
    difficulty: row.difficulty,
    dueAt: row.dueAt,
    fsrsState: row.fsrsState ?? 2,
    lapses: row.lapses,
    reps: row.reps,
    lastReviewedAt: row.lastReviewedAt,
  };
}

// ─── Completing ──────────────────────────────────────────────────────────────

async function loadSummary(db: Db, sessionId: string): Promise<ReviewSummary> {
  const [session] = await db.select().from(reviewSessions).where(eq(reviewSessions.id, sessionId));
  if (!session) throw new ServiceError("That review session does not exist.", "not_found");
  return buildSummary(db, session);
}

async function buildSummary(
  db: Db,
  session: typeof reviewSessions.$inferSelect,
): Promise<ReviewSummary> {
  const timezone = getConfig().timezone;
  const items = await db
    .select({ attemptId: reviewItems.attemptId, activityId: reviewItems.activityId })
    .from(reviewItems)
    .where(eq(reviewItems.sessionId, session.id));
  const answeredActivities = items.filter((i) => i.attemptId !== null).map((i) => i.activityId);

  const conceptRows = answeredActivities.length
    ? await db
        .selectDistinct({
          conceptId: concepts.id,
          name: concepts.name,
          topicId: concepts.topicId,
          moduleId: moduleConcepts.moduleId,
          dueAt: conceptMastery.dueAt,
          lastReviewedAt: conceptMastery.lastReviewedAt,
          needsWorkSince: conceptMastery.needsWorkSince,
        })
        .from(activityConcepts)
        .innerJoin(concepts, eq(concepts.id, activityConcepts.conceptId))
        .innerJoin(moduleConcepts, eq(moduleConcepts.conceptId, concepts.id))
        .innerJoin(conceptMastery, eq(conceptMastery.conceptId, concepts.id))
        .where(
          and(
            inArray(activityConcepts.activityId, answeredActivities),
            isNotNull(conceptMastery.enrolledAt),
            isNotNull(conceptMastery.dueAt),
            // Reviewed in this session, not merely covered by an item.
            sql`${conceptMastery.lastReviewedAt} >= ${session.startedAt}`,
          ),
        )
    : [];

  const seen = new Set<string>();
  const outcomes: ReviewConceptOutcome[] = [];
  for (const r of conceptRows) {
    if (seen.has(r.conceptId) || !r.dueAt || !r.lastReviewedAt) continue;
    seen.add(r.conceptId);
    outcomes.push({
      conceptId: r.conceptId,
      name: r.name,
      moduleId: r.moduleId,
      topicId: r.topicId,
      nextDueAt: r.dueAt,
      intervalDays: Math.max(0, localDaysBetween(r.lastReviewedAt, r.dueAt, timezone)),
      needsWork: r.needsWorkSince !== null,
      newlyNeedsWork:
        r.needsWorkSince !== null && r.needsWorkSince.getTime() >= session.startedAt.getTime(),
    });
  }
  outcomes.sort((a, b) => a.name.localeCompare(b.name));
  return {
    answered: answeredActivities.length,
    total: items.length,
    concepts: outcomes,
    newlyNeedsWork: outcomes.filter((o) => o.newlyNeedsWork),
  };
}

/**
 * Closes a session (it also closes itself after the last answer) and returns the summary.
 * Idempotent: an already closed session just returns its summary.
 */
export async function completeReviewSession(
  sessionId: string,
  deps: Pick<ReviewDeps, "db" | "clock"> = defaultDeps(),
): Promise<ReviewSummary> {
  requireUuid(sessionId, "review session");
  const { db } = deps;
  await db
    .update(reviewSessions)
    .set({ completedAt: deps.clock() })
    .where(and(eq(reviewSessions.id, sessionId), isNull(reviewSessions.completedAt)));
  return loadSummary(db, sessionId);
}

// ─── Refresher and review question sets ──────────────────────────────────────

async function createSet(
  deps: ReviewDeps,
  reason: "refresher" | "review",
  moduleId: string,
  conceptIds: string[],
): Promise<string> {
  const { db } = deps;
  const { state, reasons } = await getModuleStateFor(moduleId, db);
  if (state === "locked") throw new ServiceError(lockedMessage(reasons), "conflict");

  const [inFlight] = await db
    .select({ id: practiceSets.id })
    .from(practiceSets)
    .where(and(eq(practiceSets.moduleId, moduleId), eq(practiceSets.status, "generating")))
    .limit(1);
  if (inFlight) {
    throw new ServiceError("A practice set is already being written for this module.", "conflict");
  }
  const [set] = await db
    .insert(practiceSets)
    .values({ moduleId, reason, conceptIds, status: "generating" })
    .returning({ id: practiceSets.id });
  await enqueuePracticeSet(deps, set!.id);

  const [after] = await db
    .select({ status: practiceSets.status })
    .from(practiceSets)
    .where(eq(practiceSets.id, set!.id));
  if (after?.status === "failed") {
    throw new ServiceError(
      "The background worker is not reachable, so the practice set could not be queued. Check that the app is running with pnpm dev.",
      "unavailable",
    );
  }
  return set!.id;
}

/** Practice for a module's needs-work concepts. One generation call, only when asked. */
export async function requestRefresherSet(
  moduleId: string,
  deps: ReviewDeps = defaultDeps(),
): Promise<{ practiceSetId: string }> {
  requireUuid(moduleId, "module");
  const rows = await deps.db
    .select({ conceptId: conceptMastery.conceptId })
    .from(moduleConcepts)
    .innerJoin(conceptMastery, eq(conceptMastery.conceptId, moduleConcepts.conceptId))
    .where(and(eq(moduleConcepts.moduleId, moduleId), isNotNull(conceptMastery.needsWorkSince)));
  if (rows.length === 0) {
    throw new ServiceError("No concept in this module needs a refresher right now.", "conflict");
  }
  const practiceSetId = await createSet(
    deps,
    "refresher",
    moduleId,
    rows.map((r) => r.conceptId),
  );
  return { practiceSetId };
}

/**
 * New review questions for concepts whose saved questions ran out. Sets belong to one module, so
 * concepts from several modules make one set each (one generation call per module). A module that
 * already has a set being written is skipped.
 */
export async function requestReviewSet(
  conceptIds: string[],
  deps: ReviewDeps = defaultDeps(),
): Promise<{ practiceSetIds: string[] }> {
  const ids = [...new Set(conceptIds)];
  if (ids.length === 0) throw new ServiceError("Pick at least one concept.", "invalid");
  ids.forEach((id) => requireUuid(id, "concept"));

  const rows = await deps.db
    .select({ conceptId: moduleConcepts.conceptId, moduleId: moduleConcepts.moduleId })
    .from(moduleConcepts)
    .innerJoin(conceptMastery, eq(conceptMastery.conceptId, moduleConcepts.conceptId))
    .where(and(inArray(moduleConcepts.conceptId, ids), isNotNull(conceptMastery.enrolledAt)));
  const byModule = new Map<string, string[]>();
  for (const r of rows)
    byModule.set(r.moduleId, [...(byModule.get(r.moduleId) ?? []), r.conceptId]);
  if (byModule.size === 0) {
    throw new ServiceError("Those concepts are not in spaced review yet.", "invalid");
  }

  const practiceSetIds: string[] = [];
  for (const [moduleId, moduleConceptIds] of byModule) {
    practiceSetIds.push(await createSet(deps, "review", moduleId, moduleConceptIds));
  }
  return { practiceSetIds };
}

// ─── Module refresher block ──────────────────────────────────────────────────

export type RefresherConcept = {
  conceptId: string;
  slug: string;
  name: string;
  needsWorkSince: Date;
  /** The passage to re-read, from the most recent feedback that pointed at one. */
  reread: Reread | null;
};

export type ModuleRefresher = {
  moduleId: string;
  concepts: RefresherConcept[];
  /** A refresher set being written or ready, newest first. */
  sets: { id: string; status: (typeof practiceSets.$inferSelect)["status"] }[];
};

/** What the module page's refresher block shows. Empty `concepts` means no block. */
export async function getModuleRefresher(
  moduleId: string,
  db: Db = defaultDb,
): Promise<ModuleRefresher> {
  requireUuid(moduleId, "module");
  const needing = await db
    .select({
      conceptId: concepts.id,
      slug: concepts.slug,
      name: concepts.name,
      needsWorkSince: conceptMastery.needsWorkSince,
    })
    .from(moduleConcepts)
    .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
    .innerJoin(conceptMastery, eq(conceptMastery.conceptId, concepts.id))
    .where(and(eq(moduleConcepts.moduleId, moduleId), isNotNull(conceptMastery.needsWorkSince)))
    .orderBy(asc(concepts.name));
  if (needing.length === 0) return { moduleId, concepts: [], sets: [] };

  const feedbackRows = await db
    .select({
      conceptId: activityConcepts.conceptId,
      feedback: attempts.feedback,
    })
    .from(attempts)
    .innerJoin(activityConcepts, eq(activityConcepts.activityId, attempts.activityId))
    .where(
      inArray(
        activityConcepts.conceptId,
        needing.map((n) => n.conceptId),
      ),
    )
    .orderBy(desc(attempts.createdAt));
  const rereadByConcept = new Map<string, Reread>();
  for (const row of feedbackRows) {
    const reread = (row.feedback as { reread?: Reread | null }).reread;
    if (reread && !rereadByConcept.has(row.conceptId)) rereadByConcept.set(row.conceptId, reread);
  }

  const sets = await db
    .select({ id: practiceSets.id, status: practiceSets.status })
    .from(practiceSets)
    .where(
      and(eq(practiceSets.moduleId, moduleId), sql`${practiceSets.reason}::text = 'refresher'`),
    )
    .orderBy(desc(practiceSets.createdAt));

  return {
    moduleId,
    concepts: needing.map((n) => ({
      conceptId: n.conceptId,
      slug: n.slug,
      name: n.name,
      needsWorkSince: n.needsWorkSince!,
      reread: rereadByConcept.get(n.conceptId) ?? null,
    })),
    sets,
  };
}

// ─── Heatmap ─────────────────────────────────────────────────────────────────

export type HeatmapState = "not_started" | "learning" | "in_review" | "needs_work";

export type HeatmapConcept = {
  conceptId: string;
  slug: string;
  name: string;
  /** null when never answered. */
  score: number | null;
  lastAnsweredAt: Date | null;
  /** Local days since the last answer. */
  daysSinceAnswer: number | null;
  dueAt: Date | null;
  dueToday: boolean;
  enrolled: boolean;
  needsWork: boolean;
  state: HeatmapState;
};

export type HeatmapModule = {
  moduleId: string;
  position: number;
  title: string;
  mastered: boolean;
  concepts: HeatmapConcept[];
};

/** Concepts grouped by module in path order, with score, staleness and review state. One query. */
export async function getTopicHeatmap(
  topicId: string,
  clock: () => Date = () => new Date(),
  db: Db = defaultDb,
): Promise<HeatmapModule[]> {
  requireUuid(topicId, "topic");
  const timezone = getConfig().timezone;
  const now = clock();

  // Latest answer per concept. An assessment still in progress does not count: its answers are sealed.
  const lastAnswered = db
    .select({
      conceptId: activityConcepts.conceptId,
      atMs: sql<number>`(extract(epoch from max(${attempts.createdAt})) * 1000)::float8`.as(
        "at_ms",
      ),
    })
    .from(attempts)
    .innerJoin(activities, eq(activities.id, attempts.activityId))
    .innerJoin(activityConcepts, eq(activityConcepts.activityId, attempts.activityId))
    .leftJoin(assessments, eq(assessments.id, activities.assessmentId))
    .where(or(isNull(activities.assessmentId), ne(assessments.status, "in_progress")))
    .groupBy(activityConcepts.conceptId)
    .as("last_answered");

  const rows = await db
    .select({
      moduleId: pathModules.id,
      position: pathModules.position,
      title: pathModules.title,
      masteredAt: pathModules.masteredAt,
      conceptId: concepts.id,
      slug: concepts.slug,
      name: concepts.name,
      score: conceptMastery.score,
      attempts: conceptMastery.attempts,
      dueAt: conceptMastery.dueAt,
      enrolledAt: conceptMastery.enrolledAt,
      needsWorkSince: conceptMastery.needsWorkSince,
      lastAnsweredMs: lastAnswered.atMs,
    })
    .from(learningPaths)
    .innerJoin(pathModules, eq(pathModules.pathId, learningPaths.id))
    .innerJoin(moduleConcepts, eq(moduleConcepts.moduleId, pathModules.id))
    .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
    .leftJoin(conceptMastery, eq(conceptMastery.conceptId, concepts.id))
    .leftJoin(lastAnswered, eq(lastAnswered.conceptId, concepts.id))
    .where(eq(learningPaths.topicId, topicId))
    .orderBy(asc(pathModules.position), asc(concepts.name));

  const modules = new Map<string, HeatmapModule>();
  for (const r of rows) {
    let mod = modules.get(r.moduleId);
    if (!mod) {
      mod = {
        moduleId: r.moduleId,
        position: r.position,
        title: r.title,
        mastered: r.masteredAt !== null,
        concepts: [],
      };
      modules.set(r.moduleId, mod);
    }
    const answered = (r.attempts ?? 0) > 0 && r.score !== null;
    const enrolled = r.enrolledAt !== null;
    const needsWork = r.needsWorkSince !== null;
    const lastAnsweredAt = r.lastAnsweredMs === null ? null : new Date(Number(r.lastAnsweredMs));
    mod.concepts.push({
      conceptId: r.conceptId,
      slug: r.slug,
      name: r.name,
      score: answered ? r.score : null,
      lastAnsweredAt,
      daysSinceAnswer: lastAnsweredAt ? localDaysBetween(lastAnsweredAt, now, timezone) : null,
      dueAt: enrolled ? r.dueAt : null,
      dueToday: enrolled && r.dueAt !== null && isDueToday(r.dueAt, now, timezone),
      enrolled,
      needsWork,
      state: needsWork
        ? "needs_work"
        : enrolled
          ? "in_review"
          : answered
            ? "learning"
            : "not_started",
    });
  }
  return [...modules.values()].sort((a, b) => a.position - b.position);
}
