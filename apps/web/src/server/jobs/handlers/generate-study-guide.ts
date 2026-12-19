import type { Job } from "pg-boss";
import { processStudyGuideJob } from "@/server/services/generation";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.generateStudyGuide];

/** Study guide for one module, generated when an open module is first viewed. Throws only for retryable CLI errors. */
export async function handleGenerateStudyGuide(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) {
    await processStudyGuideJob(job.data.moduleId, attemptInfo(job));
  }
}
