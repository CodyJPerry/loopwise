import type { Job } from "pg-boss";
import { processQuizJob } from "@/server/services/generation";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.generateQuiz];

/** Quiz for one module, generated on demand. Throws only for retryable CLI errors. */
export async function handleGenerateQuiz(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) {
    await processQuizJob(job.data.moduleId, attemptInfo(job));
  }
}
