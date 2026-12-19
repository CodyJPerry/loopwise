import type { Job } from "pg-boss";
import { ingestSource } from "@/server/ingest/pipeline";
import { QUEUES, type JobPayloads } from "../queues";

type Payload = JobPayloads[typeof QUEUES.ingestSource];

export async function handleIngestSource(jobs: Job<Payload>[]): Promise<void> {
  for (const job of jobs) {
    const result = await ingestSource(job.data.sourceId);
    console.log(`[worker] ingest-source ${job.data.sourceId}: ${result.status}`);
  }
}
