import type { Job } from "pg-boss";
import { runDraft } from "@/server/services/program-drafts";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.draftProgram];

/** Research (optional) then the draft for one program draft. Throws only for retryable CLI errors. */
export async function handleDraftProgram(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) await runDraft(job.data.draftId, attemptInfo(job));
}
