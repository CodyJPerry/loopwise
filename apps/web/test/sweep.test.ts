// Startup sweep: cancels jobs a dead worker left active and re-queues rows stuck on "generating".
// Real Postgres for the app rows; the job queue is an in-memory fake. Skipped without Postgres.
import { eq } from "drizzle-orm";
import type { SendOptions } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  assessments,
  learningTopics,
  pathModules,
  practiceSets,
  studyGuides,
} from "@/server/db/schema";
import { QUEUES, type JobPayloads, type QueueName } from "@/server/jobs/queues";
import { sweepOrphanedGenerationJobs, type SweepQueue } from "@/server/jobs/sweep";
import { getLearningPath } from "@/server/services/generation";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[sweep.test] Postgres is not reachable; skipping integration tests.");
}

class FakeQueue implements SweepQueue {
  active = new Map<QueueName, string[]>();
  waiting = new Map<QueueName, Record<string, string>[]>();
  cancelled: { queue: QueueName; ids: string[] }[] = [];
  sent: { queue: QueueName; payload: Record<string, string>; options: SendOptions }[] = [];

  async activeJobIds(queue: QueueName) {
    return this.active.get(queue) ?? [];
  }
  async cancel(queue: QueueName, ids: string[]) {
    this.cancelled.push({ queue, ids });
  }
  async waitingKeys(queue: QueueName, field: string) {
    return new Set((this.waiting.get(queue) ?? []).map((p) => p[field]!));
  }
  async enqueue<Q extends QueueName>(queue: Q, payload: JobPayloads[Q], options: SendOptions) {
    this.sent.push({ queue, payload: payload as Record<string, string>, options });
    return "job-id";
  }
  sentFor(queue: QueueName, field: string, id: string) {
    return this.sent.filter((s) => s.queue === queue && s.payload[field] === id);
  }
}

describe.skipIf(!dbUp)("startup sweep for orphaned generation jobs", () => {
  let topicId: string;
  let moduleA: string;
  let moduleB: string;
  let assessmentId: string;
  let practiceSetId: string;
  let waitingSetId: string;

  beforeAll(async () => {
    const seed = await seedTopicWithQuiz(db, "Sweep fixture");
    topicId = seed.topicId;
    const path = await getLearningPath(topicId);
    moduleA = path.modules[0]!.id;
    moduleB = path.modules[1]!.id;

    await db
      .update(learningTopics)
      .set({ generationStatus: "mapping" })
      .where(eq(learningTopics.id, topicId));
    await db
      .update(pathModules)
      .set({ quizStatus: "generating" })
      .where(eq(pathModules.id, moduleB));
    await db.insert(studyGuides).values({ moduleId: moduleA, status: "generating" });
    const [a] = await db
      .insert(assessments)
      .values({ moduleId: moduleA, attemptNumber: 1, status: "generating" })
      .returning({ id: assessments.id });
    assessmentId = a!.id;
    const [s1] = await db
      .insert(practiceSets)
      .values({ moduleId: moduleA, reason: "targeted", conceptIds: [], status: "generating" })
      .returning({ id: practiceSets.id });
    practiceSetId = s1!.id;
    const [s2] = await db
      .insert(practiceSets)
      .values({ moduleId: moduleA, reason: "targeted", conceptIds: [], status: "generating" })
      .returning({ id: practiceSets.id });
    waitingSetId = s2!.id;
  });

  afterAll(async () => {
    await db.delete(learningTopics).where(eq(learningTopics.id, topicId));
    await pool.end();
  });

  it("cancels active jobs and re-queues every stuck row with the generation retry policy", async () => {
    const queue = new FakeQueue();
    queue.active.set(QUEUES.generateConceptMap, ["dead-1"]);
    queue.active.set(QUEUES.generateAssessment, ["dead-2", "dead-3"]);
    const result = await sweepOrphanedGenerationJobs(db, queue);

    expect(result.cancelledJobs).toBe(3);
    expect(queue.cancelled).toContainEqual({ queue: QUEUES.generateConceptMap, ids: ["dead-1"] });
    expect(queue.cancelled).toContainEqual({
      queue: QUEUES.generateAssessment,
      ids: ["dead-2", "dead-3"],
    });

    expect(queue.sentFor(QUEUES.generateConceptMap, "topicId", topicId)).toHaveLength(1);
    expect(queue.sentFor(QUEUES.generateQuiz, "moduleId", moduleB)).toHaveLength(1);
    expect(queue.sentFor(QUEUES.generateStudyGuide, "moduleId", moduleA)).toHaveLength(1);
    expect(queue.sentFor(QUEUES.generateAssessment, "assessmentId", assessmentId)).toHaveLength(1);
    expect(queue.sentFor(QUEUES.generatePracticeSet, "practiceSetId", practiceSetId)).toHaveLength(
      1,
    );
    // A topic that is mapping is not also queued for the path stage.
    expect(queue.sentFor(QUEUES.generateLearningPath, "topicId", topicId)).toHaveLength(0);

    const sent = queue.sentFor(QUEUES.generateAssessment, "assessmentId", assessmentId)[0]!;
    expect(sent.options).toMatchObject({ retryLimit: 5, retryBackoff: true });
    expect(sent.options.expireInSeconds).toBeGreaterThan(0);
  });

  it("leaves rows alone when a job is already waiting for them", async () => {
    const queue = new FakeQueue();
    queue.waiting.set(QUEUES.generatePracticeSet, [{ practiceSetId: waitingSetId }]);
    await sweepOrphanedGenerationJobs(db, queue);
    expect(queue.sentFor(QUEUES.generatePracticeSet, "practiceSetId", waitingSetId)).toHaveLength(
      0,
    );
    expect(queue.sentFor(QUEUES.generatePracticeSet, "practiceSetId", practiceSetId)).toHaveLength(
      1,
    );
  });

  it("sends a pathing topic to the learning-path queue, and ignores rows that are not generating", async () => {
    await db
      .update(learningTopics)
      .set({ generationStatus: "pathing" })
      .where(eq(learningTopics.id, topicId));
    await db.update(pathModules).set({ quizStatus: "ready" }).where(eq(pathModules.id, moduleB));
    const queue = new FakeQueue();
    await sweepOrphanedGenerationJobs(db, queue);
    expect(queue.sentFor(QUEUES.generateLearningPath, "topicId", topicId)).toHaveLength(1);
    expect(queue.sentFor(QUEUES.generateConceptMap, "topicId", topicId)).toHaveLength(0);
    expect(queue.sentFor(QUEUES.generateQuiz, "moduleId", moduleB)).toHaveLength(0);
  });

  it("does nothing when the queue is idle and no rows are stuck", async () => {
    await db
      .update(learningTopics)
      .set({ generationStatus: "ready" })
      .where(eq(learningTopics.id, topicId));
    await db.update(studyGuides).set({ status: "ready" }).where(eq(studyGuides.moduleId, moduleA));
    await db.update(assessments).set({ status: "failed" }).where(eq(assessments.id, assessmentId));
    await db
      .update(practiceSets)
      .set({ status: "ready" })
      .where(eq(practiceSets.moduleId, moduleA));
    const queue = new FakeQueue();
    const result = await sweepOrphanedGenerationJobs(db, queue);
    expect(result.cancelledJobs).toBe(0);
    expect(queue.sent.filter((s) => Object.values(s.payload).includes(topicId))).toHaveLength(0);
    expect(queue.sent.filter((s) => Object.values(s.payload).includes(moduleA))).toHaveLength(0);
  });
});
