import type { Job } from "pg-boss";
import { runReplan } from "@/server/services/program-replans";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.replanProgram];

/** "Check the plan" for one completed course. Throws only for retryable CLI errors. */
export async function handleReplanProgram(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) await runReplan(job.data.replanId, attemptInfo(job));
}
