import type { Job } from "pg-boss";
import { processAssessmentJob } from "@/server/services/generation";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.generateAssessment];

/** Fresh questions for one assessment attempt (status generating -> in_progress or failed). Throws only for retryable CLI errors. */
export async function handleGenerateAssessment(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) {
    await processAssessmentJob(job.data.assessmentId, attemptInfo(job));
  }
}
