import type { Job } from "pg-boss";
import { runProjectBrief } from "@/server/services/projects";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.generateProjectBrief];

/** Writes the project brief for one course. Throws only for retryable CLI errors. */
export async function handleGenerateProjectBrief(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) await runProjectBrief(job.data.projectId, attemptInfo(job));
}
