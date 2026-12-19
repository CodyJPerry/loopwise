import type { Job } from "pg-boss";
import { processLearningPathJob } from "@/server/services/generation";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.generateLearningPath];

/** Learning path from the stored concept map. Throws only for retryable CLI errors. */
export async function handleGenerateLearningPath(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) {
    await processLearningPathJob(job.data.topicId, attemptInfo(job));
  }
}
