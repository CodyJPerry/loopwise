import { getConfig } from "@/config";
import { db, pool } from "@/server/db/client";
import { getBoss } from "@/server/jobs/boss";
import { handlers } from "@/server/jobs/handlers";
import { QUEUES } from "@/server/jobs/queues";
import { shutdownVerificationPool } from "@/server/generation/verify-code";
import { killActiveCliProcesses } from "@/server/llm/client";
import { runStartupSweep } from "@/server/jobs/sweep";

async function main() {
  const { appName, generationConcurrency } = getConfig();
  const boss = await getBoss();
  // Single local worker: anything pg-boss still shows as active belongs to a dead process.
  await runStartupSweep(db);

  await boss.work(QUEUES.ingestSource, handlers[QUEUES.ingestSource]);
  // Generation calls spend the Claude subscription's usage. localConcurrency is per queue, so
  // the real cap is the process-wide semaphore in getGenerationClient (llm/limit.ts): at most
  // GENERATION_CONCURRENCY Claude calls at once across all queues; other jobs wait their turn.
  // Metadata gives handlers retryCount/retryLimit.
  const generationOptions = { localConcurrency: generationConcurrency, includeMetadata: true };
  await boss.work(
    QUEUES.generateConceptMap,
    generationOptions,
    handlers[QUEUES.generateConceptMap],
  );
  await boss.work(
    QUEUES.generateLearningPath,
    generationOptions,
    handlers[QUEUES.generateLearningPath],
  );
  await boss.work(QUEUES.generateQuiz, generationOptions, handlers[QUEUES.generateQuiz]);
  await boss.work(
    QUEUES.generateStudyGuide,
    generationOptions,
    handlers[QUEUES.generateStudyGuide],
  );
  await boss.work(
    QUEUES.generateAssessment,
    generationOptions,
    handlers[QUEUES.generateAssessment],
  );
  await boss.work(
    QUEUES.generatePracticeSet,
    generationOptions,
    handlers[QUEUES.generatePracticeSet],
  );
  await boss.work(QUEUES.generateLessons, generationOptions, handlers[QUEUES.generateLessons]);
  // Owner-pressed drafting calls share the same process-wide Claude limit through
  // getGenerationClient, so they never run beside a generation call.
  await boss.work(QUEUES.draftProgram, generationOptions, handlers[QUEUES.draftProgram]);
  await boss.work(QUEUES.redraftCourse, generationOptions, handlers[QUEUES.redraftCourse]);
  await boss.work(QUEUES.replanProgram, generationOptions, handlers[QUEUES.replanProgram]);
  // Owner-pressed project calls (the brief, and the review after a repo fetch), same limit.
  await boss.work(
    QUEUES.generateProjectBrief,
    generationOptions,
    handlers[QUEUES.generateProjectBrief],
  );
  await boss.work(
    QUEUES.reviewProjectSubmission,
    generationOptions,
    handlers[QUEUES.reviewProjectSubmission],
  );

  console.log(
    `[worker] ${appName} worker started, listening on ${Object.values(QUEUES).join(", ")}`,
  );

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[worker] ${signal} received, shutting down`);
    // Stop Claude CLI children first: left running they would outlive this process and keep
    // spending usage while the next worker's sweep runs the same job again. Their calls reject
    // with a retryable "interrupted" error, so handlers rethrow and pg-boss records a retry
    // during the graceful stop below.
    const stopped = await killActiveCliProcesses();
    if (stopped > 0) console.log(`[worker] stopped ${stopped} running Claude call(s)`);
    // The code-challenge verification sandbox (started lazily on the first challenge).
    await shutdownVerificationPool();
    await boss.stop({ graceful: true, timeout: 10_000 });
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[worker] fatal:", error);
  process.exit(1);
});
