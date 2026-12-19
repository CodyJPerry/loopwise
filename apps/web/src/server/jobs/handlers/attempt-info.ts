import type { Job, JobWithMetadata } from "pg-boss";
import type { JobAttemptInfo } from "@/server/services/generation";

/**
 * Generation workers run with `includeMetadata: true`, so jobs carry retryCount and retryLimit.
 * Without metadata, treat the run as the last attempt: failing cleanly beats retrying blindly.
 */
export function attemptInfo(job: Job<unknown>): JobAttemptInfo {
  const meta = job as Partial<JobWithMetadata<unknown>>;
  if (typeof meta.retryCount !== "number" || typeof meta.retryLimit !== "number") {
    return { lastAttempt: true };
  }
  return { lastAttempt: meta.retryCount >= meta.retryLimit };
}
