import type { Job } from "pg-boss";
import { runProjectReview } from "@/server/services/projects";
import { QUEUES, type JobPayloads } from "../queues";
import { attemptInfo } from "./attempt-info";

type Payload = JobPayloads[typeof QUEUES.reviewProjectSubmission];

/** Fetches the submitted repo, then reviews it. Throws only for retryable CLI errors. */
export async function handleReviewProjectSubmission(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) await runProjectReview(job.data.submissionId, attemptInfo(job));
}
