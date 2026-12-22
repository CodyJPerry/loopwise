// Startup sweep for generation jobs orphaned by a worker restart.
//
// Loopwise runs exactly one local worker (docs/DECISIONS.md). So when a worker starts, no
// generation job can genuinely still be running: every job pg-boss shows as `active` belongs to
// a process that is gone (a crash, or `tsx watch` restarting on a save). pg-boss would only
// reclaim such a job when it expires, which for generation jobs is hours, leaving the topic,
// quiz, study guide, practice set or assessment stuck on "generating" meanwhile.
//
// The sweep therefore (1) cancels every active job in the generation queues, then (2) re-queues
// each app row still in a generating state that has no waiting job. Handlers persist
// idempotently and are status-guarded, so running the work again is safe. Do not run this with
// more than one worker: it would cancel the other worker's live jobs.
import { backfillCodeLanguages } from "@/server/services/code-language";
import { enrollMasteredModules } from "@/server/services/review-enroll";
import { eq, sql } from "drizzle-orm";
import type { SendOptions } from "pg-boss";
import type { Db } from "@/server/db/client";
import {
  assessments,
  learningTopics,
  moduleLessons,
  pathModules,
  practiceSets,
  studyGuides,
} from "@/server/db/schema";
import { failInterruptedDrafts } from "@/server/services/program-drafts";
import { failInterruptedProjects } from "@/server/services/projects";
import { failInterruptedReplans } from "@/server/services/program-replans";
import { getBoss } from "./boss";
import { CONCEPT_MAP_CALLS, SINGLE_STAGE_CALLS, generationJobOptions } from "./generation-jobs";
import { QUEUES, type JobPayloads, type QueueName } from "./queues";

/** Queues whose work spends Claude calls (and so can be orphaned mid-call). */
export const SWEPT_QUEUES = [
  QUEUES.generateConceptMap,
  QUEUES.generateLearningPath,
  QUEUES.generateQuiz,
  QUEUES.generateStudyGuide,
  QUEUES.generateAssessment,
  QUEUES.generatePracticeSet,
  QUEUES.generateLessons,
] as const satisfies readonly QueueName[];

/** The job queue operations the sweep needs; pg-boss in production, an in-memory fake in tests. */
export interface SweepQueue {
  /** Ids of jobs a (dead) worker still holds as active. */
  activeJobIds(queue: QueueName): Promise<string[]>;
  cancel(queue: QueueName, ids: string[]): Promise<void>;
  /** Payload values of `field` for jobs waiting to run (created or retry). */
  waitingKeys(queue: QueueName, field: string): Promise<Set<string>>;
  enqueue<Q extends QueueName>(
    queue: Q,
    payload: JobPayloads[Q],
    options: SendOptions,
  ): Promise<unknown>;
}

/** Queues that spend the owner-pressed drafting and replanning calls. Their rows are failed, not re-queued. */
export const DRAFT_SWEPT_QUEUES = [
  QUEUES.draftProgram,
  QUEUES.redraftCourse,
  QUEUES.replanProgram,
] as const satisfies readonly QueueName[];

export interface SweepResult {
  cancelledJobs: number;
  requeued: { queue: QueueName; id: string }[];
}

type StuckRow = { queue: QueueName; field: string; id: string; calls: number };

async function findStuckRows(db: Db): Promise<StuckRow[]> {
  const [mapping, pathing, quizzes, guides, assessmentRows, sets, lessonRows] = await Promise.all([
    db
      .select({ id: learningTopics.id })
      .from(learningTopics)
      .where(eq(learningTopics.generationStatus, "mapping")),
    db
      .select({ id: learningTopics.id })
      .from(learningTopics)
      .where(eq(learningTopics.generationStatus, "pathing")),
    db
      .select({ id: pathModules.id })
      .from(pathModules)
      .where(eq(pathModules.quizStatus, "generating")),
    db
      .select({ id: studyGuides.moduleId })
      .from(studyGuides)
      .where(eq(studyGuides.status, "generating")),
    db.select({ id: assessments.id }).from(assessments).where(eq(assessments.status, "generating")),
    db
      .select({ id: practiceSets.id })
      .from(practiceSets)
      .where(eq(practiceSets.status, "generating")),
    db
      .select({ id: moduleLessons.moduleId })
      .from(moduleLessons)
      .where(eq(moduleLessons.status, "generating")),
  ]);
  const rows = (
    queue: QueueName,
    field: string,
    calls: number,
    found: { id: string }[],
  ): StuckRow[] => found.map(({ id }) => ({ queue, field, id, calls }));
  return [
    ...rows(QUEUES.generateConceptMap, "topicId", CONCEPT_MAP_CALLS, mapping),
    ...rows(QUEUES.generateLearningPath, "topicId", SINGLE_STAGE_CALLS, pathing),
    ...rows(QUEUES.generateQuiz, "moduleId", SINGLE_STAGE_CALLS, quizzes),
    ...rows(QUEUES.generateStudyGuide, "moduleId", SINGLE_STAGE_CALLS, guides),
    ...rows(QUEUES.generateAssessment, "assessmentId", SINGLE_STAGE_CALLS, assessmentRows),
    ...rows(QUEUES.generatePracticeSet, "practiceSetId", SINGLE_STAGE_CALLS, sets),
    ...rows(QUEUES.generateLessons, "moduleId", SINGLE_STAGE_CALLS, lessonRows),
  ];
}

export async function sweepOrphanedGenerationJobs(db: Db, queue: SweepQueue): Promise<SweepResult> {
  let cancelledJobs = 0;
  for (const name of SWEPT_QUEUES) {
    const ids = await queue.activeJobIds(name);
    if (ids.length === 0) continue;
    await queue.cancel(name, ids);
    cancelledJobs += ids.length;
  }

  const requeued: SweepResult["requeued"] = [];
  const waiting = new Map<string, Set<string>>();
  for (const row of await findStuckRows(db)) {
    const waitKey = `${row.queue}:${row.field}`;
    let keys = waiting.get(waitKey);
    if (!keys) {
      keys = await queue.waitingKeys(row.queue, row.field);
      waiting.set(waitKey, keys);
    }
    if (keys.has(row.id)) continue;
    const payload = { [row.field]: row.id } as JobPayloads[typeof row.queue];
    await queue.enqueue(row.queue, payload, generationJobOptions(row.calls));
    requeued.push({ queue: row.queue, id: row.id });
  }
  return { cancelledJobs, requeued };
}

/** pg-boss-backed queue. Reads the job table directly: findJobs cannot filter by state alone. */
export async function createBossSweepQueue(db: Db): Promise<SweepQueue> {
  const boss = await getBoss();
  const idsFrom = (rows: unknown) => (rows as { rows: { id: string }[] }).rows.map((r) => r.id);
  return {
    async activeJobIds(queue) {
      return idsFrom(
        await db.execute(sql`select id from pgboss.job where name = ${queue} and state = 'active'`),
      );
    },
    async cancel(queue, ids) {
      await boss.cancel(queue, ids);
    },
    async waitingKeys(queue, field) {
      const result = await db.execute(
        sql`select data ->> ${field} as id from pgboss.job
            where name = ${queue} and state in ('created', 'retry') and data ->> ${field} is not null`,
      );
      return new Set(idsFrom(result));
    },
    enqueue: (queue, payload, options) => boss.send(queue, payload, options),
  };
}

/**
 * Drafts and replans are owner-pressed, so an orphaned one is failed (the owner presses again)
 * rather than re-queued. Kept apart from `sweepOrphanedGenerationJobs` so tests of that function
 * never touch draft rows. Returns the number of jobs cancelled and rows failed.
 */
export async function sweepOrphanedDraftJobs(
  db: Db,
  queue: SweepQueue,
): Promise<{ cancelledJobs: number; failedRows: number }> {
  let cancelledJobs = 0;
  for (const name of DRAFT_SWEPT_QUEUES) {
    const ids = await queue.activeJobIds(name);
    if (ids.length === 0) continue;
    await queue.cancel(name, ids);
    cancelledJobs += ids.length;
  }
  const failedRows =
    (await failInterruptedDrafts(db, {
      drafts: await queue.waitingKeys(QUEUES.draftProgram, "draftId"),
      redrafts: await queue.waitingKeys(QUEUES.redraftCourse, "draftId"),
    })) +
    (await failInterruptedReplans(db, await queue.waitingKeys(QUEUES.replanProgram, "replanId")));
  return { cancelledJobs, failedRows };
}

/** Queues that spend the owner-pressed project calls. Their rows are failed, not re-queued. */
export const PROJECT_SWEPT_QUEUES = [
  QUEUES.generateProjectBrief,
  QUEUES.reviewProjectSubmission,
] as const satisfies readonly QueueName[];

/**
 * Project briefs and reviews are owner-pressed, so an orphaned one is failed (the owner presses
 * Try again) and its job cancelled, never re-queued. Returns jobs cancelled and rows failed.
 */
export async function sweepOrphanedProjectJobs(
  db: Db,
  queue: SweepQueue,
  /** Tests only: touch just these rows (the development database is shared). */
  onlyIds?: Parameters<typeof failInterruptedProjects>[2],
): Promise<{ cancelledJobs: number; failedRows: number }> {
  let cancelledJobs = 0;
  for (const name of PROJECT_SWEPT_QUEUES) {
    const ids = await queue.activeJobIds(name);
    if (ids.length === 0) continue;
    await queue.cancel(name, ids);
    cancelledJobs += ids.length;
  }
  const failedRows = await failInterruptedProjects(
    db,
    {
      briefs: await queue.waitingKeys(QUEUES.generateProjectBrief, "projectId"),
      submissions: await queue.waitingKeys(QUEUES.reviewProjectSubmission, "submissionId"),
    },
    onlyIds,
  );
  return { cancelledJobs, failedRows };
}

export async function runStartupSweep(db: Db): Promise<SweepResult> {
  const sweepQueue = await createBossSweepQueue(db);
  const result = await sweepOrphanedGenerationJobs(db, sweepQueue);
  const drafts = await sweepOrphanedDraftJobs(db, sweepQueue);
  const projects = await sweepOrphanedProjectJobs(db, sweepQueue);
  if (projects.cancelledJobs > 0 || projects.failedRows > 0) {
    console.log(
      `[worker] sweep: cancelled ${projects.cancelledJobs} project job(s), failed ${projects.failedRows} interrupted brief or review row(s)`,
    );
  }
  if (drafts.cancelledJobs > 0 || drafts.failedRows > 0) {
    console.log(
      `[worker] sweep: cancelled ${drafts.cancelledJobs} draft job(s), failed ${drafts.failedRows} interrupted draft or plan check row(s)`,
    );
  }
  if (result.cancelledJobs > 0 || result.requeued.length > 0) {
    console.log(
      `[worker] sweep: cancelled ${result.cancelledJobs} orphaned job(s), re-queued ${result.requeued.length} stuck item(s)`,
    );
  }
  // Topics that predate code-language detection get a value before the first generation runs.
  try {
    const detected = await backfillCodeLanguages(db);
    if (detected > 0) console.log(`[worker] detected the code language of ${detected} topic(s)`);
  } catch (error) {
    console.error("[worker] code language backfill failed:", error);
  }
  // Concepts of modules mastered before spaced review existed get their first schedule.
  try {
    const enrolled = await enrollMasteredModules(db);
    if (enrolled > 0) console.log(`[worker] enrolled ${enrolled} concept(s) in spaced review`);
  } catch (error) {
    console.error("[worker] review enrollment backfill failed:", error);
  }
  return result;
}
