import type { Job } from "pg-boss";
import { processPracticeSetJob } from "@/server/services/generation";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.generatePracticeSet];

/** Items for one targeted or prescription practice set (generating -> ready or failed). Throws only for retryable CLI errors. */
export async function handleGeneratePracticeSet(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) {
    await processPracticeSetJob(job.data.practiceSetId, attemptInfo(job));
  }
}
