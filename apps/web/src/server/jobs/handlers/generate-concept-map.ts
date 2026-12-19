import type { Job } from "pg-boss";
import { processConceptMapJob } from "@/server/services/generation";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.generateConceptMap];

/** Concept map, then chains generate-learning-path. Throws only for retryable CLI errors. */
export async function handleGenerateConceptMap(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) {
    await processConceptMapJob(job.data.topicId, attemptInfo(job));
  }
}
