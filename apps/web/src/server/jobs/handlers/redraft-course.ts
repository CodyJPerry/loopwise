import type { Job } from "pg-boss";
import { runRedraft } from "@/server/services/program-drafts";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.redraftCourse];

/** Replaces one course of a draft. Throws only for retryable CLI errors. */
export async function handleRedraftCourse(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) {
    await runRedraft(job.data.draftId, job.data.index, job.data.instruction, attemptInfo(job));
  }
}
