import { PgBoss, type SendOptions } from "pg-boss";
import { getConfig } from "@/config";
import { QUEUES, type JobPayloads, type QueueName } from "./queues";

// pg-boss keeps its own tables in the "pgboss" schema of the same database.
// Queues must be created explicitly (pg-boss v10+).
const QUEUE_OPTIONS = {
  retryLimit: 1,
  retryDelay: 5,
  expireInSeconds: 15 * 60,
} as const;

const globalForBoss = globalThis as unknown as { loopwiseBoss?: Promise<PgBoss> };

async function createBoss(): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString: getConfig().databaseUrl, schema: "pgboss" });
  boss.on("error", (error) => console.error("[pg-boss] error:", error));
  await boss.start();
  for (const name of Object.values(QUEUES)) {
    await boss.createQueue(name, QUEUE_OPTIONS);
  }
  return boss;
}

/** One started pg-boss instance per process (worker and Next.js server both use it). */
export function getBoss(): Promise<PgBoss> {
  globalForBoss.loopwiseBoss ??= createBoss().catch((error) => {
    globalForBoss.loopwiseBoss = undefined;
    throw error;
  });
  return globalForBoss.loopwiseBoss;
}

/** `options` overrides the queue defaults per job (generation jobs use longer expiry and backoff). */
export async function enqueue<Q extends QueueName>(
  queue: Q,
  payload: JobPayloads[Q],
  options?: SendOptions,
): Promise<string | null> {
  const boss = await getBoss();
  return options ? boss.send(queue, payload, options) : boss.send(queue, payload);
}
