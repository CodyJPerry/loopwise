// Enqueue helpers for the Claude generation queues, with the one retry policy they all share.
// Services that create a row in status "generating" call the matching helper right after.
import { getConfig } from "@/config";
import { enqueue } from "./boss";
import { QUEUES } from "./queues";

/**
 * Retries are only for transient CLI failures (usage limit, overload, timeout): handlers rethrow
 * those and fail everything else at once. Backoff from 2 min doubling up to 1 h gives roughly
 * 2 hours of retrying, long enough for most usage-limit windows.
 */
export const GENERATION_RETRY = {
  retryLimit: 5,
  retryDelay: 120,
  retryBackoff: true,
  retryDelayMax: 3600,
} as const;

/** Every stage makes up to 2 calls (one validation retry). Long sources make more. */
export const SINGLE_STAGE_CALLS = 2;
export const CONCEPT_MAP_CALLS = 12; // up to 5 sections + merge, two attempts each

/** Queues whose handlers call Claude; they share one process-wide call limit in the worker. */
export const GENERATION_QUEUE_COUNT = Object.values(QUEUES).filter((q) =>
  q.startsWith("generate-"),
).length;

/**
 * Seconds a job may wait for the worker's shared CLI permit (llm/limit.ts) before its own calls
 * run. Budget: every other active generation job runs one full single-stage job (two calls at the
 * full timeout) ahead of this one, spread over GENERATION_CONCURRENCY permits. A strict worst case
 * (concept maps with 12 calls, every call timing out) would be many hours, and that would leave a
 * job from a crashed worker stuck for as long before pg-boss reclaims it.
 */
export function semaphoreWaitBudgetSeconds(
  claudeTimeoutMs: number,
  generationConcurrency: number,
): number {
  const otherActiveJobs = GENERATION_QUEUE_COUNT * generationConcurrency - 1;
  return Math.ceil(
    (otherActiveJobs * SINGLE_STAGE_CALLS * claudeTimeoutMs) / 1000 / generationConcurrency,
  );
}

/**
 * pg-boss expiry counts from when the job becomes active, which now includes waiting for the
 * shared CLI permit. The CLI timeout itself starts only when the child process spawns.
 */
export function generationJobOptions(callsPerJob: number) {
  const { claudeTimeoutMs, generationConcurrency } = getConfig();
  return {
    ...GENERATION_RETRY,
    expireInSeconds:
      Math.ceil((claudeTimeoutMs * callsPerJob) / 1000) +
      semaphoreWaitBudgetSeconds(claudeTimeoutMs, generationConcurrency) +
      300,
  };
}

/** Queue the study guide for a module whose `study_guides` row is in status generating. */
export function enqueueStudyGuideGeneration(moduleId: string): Promise<string | null> {
  return enqueue(QUEUES.generateStudyGuide, { moduleId }, generationJobOptions(SINGLE_STAGE_CALLS));
}

/**
 * Queue the questions for an `assessments` row in status generating. The job moves it to
 * in_progress (questions ready) or failed (with a learner-readable `error`).
 */
export function enqueueAssessmentGeneration(assessmentId: string): Promise<string | null> {
  return enqueue(
    QUEUES.generateAssessment,
    { assessmentId },
    generationJobOptions(SINGLE_STAGE_CALLS),
  );
}

/**
 * Queue the items for a `practice_sets` row in status generating. The job moves it to ready or
 * failed (with a learner-readable `error`).
 */
export function enqueuePracticeSetGeneration(practiceSetId: string): Promise<string | null> {
  return enqueue(
    QUEUES.generatePracticeSet,
    { practiceSetId },
    generationJobOptions(SINGLE_STAGE_CALLS),
  );
}

/**
 * Queue the lessons for a module whose `module_lessons` row is in status generating. The job moves
 * it to ready (lessons written) or failed (with a learner-readable `error`).
 */
export function enqueueLessonsGeneration(moduleId: string): Promise<string | null> {
  return enqueue(QUEUES.generateLessons, { moduleId }, generationJobOptions(SINGLE_STAGE_CALLS));
}
