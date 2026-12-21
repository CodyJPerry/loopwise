import type { Job } from "pg-boss";
import { processLessonsJob } from "@/server/services/generation";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.generateLessons];

/** Lessons for one module, generated when an open module is first viewed. Throws only for retryable CLI errors. */
export async function handleGenerateLessons(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) {
    await processLessonsJob(job.data.moduleId, attemptInfo(job));
  }
}
