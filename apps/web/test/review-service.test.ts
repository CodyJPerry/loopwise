// Spaced review against real Postgres: enrollment at Pass, the startup backfill, the queue, session
// item selection, answering (schedule, lapse rule, needs work), refresher and review sets. The fake
// client replaces only the grading model; the job queue is a spy. Skipped when Postgres is down.
import type { QuizItem } from "contracts";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  conceptMastery,
  concepts,
  learningTopics,
  moduleConcepts,
  pathModules,
  practiceSets,
  reviewItems,
  reviewSessions,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { gradeAndStoreAttempt, submitAttempt } from "@/server/services/attempts";
import {
  submitAssessment,
  getModuleStateFor,
  type AssessmentDeps,
} from "@/server/services/assessments";
import {
  completeReviewSession,
  getModuleRefresher,
  getReviewQueue,
  getReviewSession,
  requestRefresherSet,
  requestReviewSet,
  startReviewSession,
  submitReviewAnswer,
  type ReviewDeps,
} from "@/server/services/review";
import { enrollMasteredModules } from "@/server/services/review-enroll";
import { getLearningPath } from "@/server/services/generation";
import { FakeLlmClient } from "./helpers/fake-llm";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

// Pin the zone before any import reads the config: "today" must not depend on the machine.
vi.hoisted(() => {
  process.env.LOOPWISE_TIMEZONE = "UTC";
});

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[review-service.test] Postgres is not reachable; skipping integration tests.");
}

const at = (dayOffset: number, hour = 10) => new Date(Date.UTC(2026, 11, 1 + dayOffset, hour));
const DAY = 86_400_000;

const grade = (score: number) => ({
  score,
  feedback: score >= 0.7 ? "Good." : "Not quite.",
  concepts_shown: [],
  concepts_missed: [],
});

async function rejection(promise: Promise<unknown>): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

describe.skipIf(!dbUp)("spaced review", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let module2: string;
  let scopeId: string;
  let closureId: string;
  const assessmentActivityIds: string[] = [];

  let now = at(0);
  const enqueued: { name: string; payload: Record<string, unknown> }[] = [];
  let replies: unknown[] = [];
  const deps = (): ReviewDeps & AssessmentDeps => ({
    db,
    clock: () => now,
    enqueue: async (name, payload) => {
      enqueued.push({ name, payload: payload as Record<string, unknown> });
    },
    client: new FakeLlmClient(replies),
    model: "fake-sonnet",
  });

  const mcItem = (prompt: string, slug: string): QuizItem =>
    ({
      id: "x",
      kind: "multiple_choice",
      prompt,
      concepts: [slug],
      anchors: [{ chunk_id: seed.chunks[1]!.id, label: "#closure" }],
      options: [
        { text: "Right", correct: true },
        { text: "Wrong", correct: false },
        { text: "Also wrong", correct: false },
      ],
      answer: "Right.",
      rubric: { full: "Full.", partial: "n/a", wrong: "Wrong." },
      difficulty: 1,
    }) as unknown as QuizItem;

  const writtenItem = (prompt: string, slug: string): QuizItem =>
    ({
      id: "x",
      kind: "short_answer",
      prompt,
      concepts: [slug],
      anchors: [{ chunk_id: seed.chunks[1]!.id, label: "#closure" }],
      answer: "The model answer.",
      rubric: { full: "Full.", partial: "Partial.", wrong: "Wrong." },
      difficulty: 1,
    }) as unknown as QuizItem;

  /** Adds a practice item (in `setId`, or the module's own practice set) for one concept. */
  async function addItem(item: QuizItem, conceptId: string, setId: string, position: number) {
    const [activity] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: item as unknown as Record<string, unknown>,
        difficulty: 1,
        position,
        practiceSetId: setId,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: activity!.id, conceptId });
    return activity!.id;
  }

  /** An option index that is right or wrong for a stored multiple choice item (order may be shuffled). */
  const optionFor = async (activityId: string, correct: boolean) => {
    const [row] = await db
      .select({ payload: activities.payload })
      .from(activities)
      .where(eq(activities.id, activityId));
    const options = (row!.payload as unknown as QuizItem).options ?? [];
    return options.findIndex((o) => o.correct === correct);
  };
  const activityOf = async (itemId: string) =>
    (
      await db
        .select({ activityId: reviewItems.activityId })
        .from(reviewItems)
        .where(eq(reviewItems.id, itemId))
    )[0]!.activityId;

  const masteryOf = async (conceptId: string) =>
    (await db.select().from(conceptMastery).where(eq(conceptMastery.conceptId, conceptId)))[0]!;

  const setDue = (conceptId: string, dueAt: Date) =>
    db.update(conceptMastery).set({ dueAt }).where(eq(conceptMastery.conceptId, conceptId));

  let setId: string;
  let practiceOnlyMc: string;

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Review fixture");
    const path = await getLearningPath(seed.topicId);
    module2 = path.modules[1]!.id;
    const rows = await db.select().from(concepts).where(eq(concepts.topicId, seed.topicId));
    scopeId = rows.find((c) => c.slug === "lexical-scope")!.id;
    closureId = rows.find((c) => c.slug === "closure")!.id;

    const [set] = await db
      .insert(practiceSets)
      .values({
        moduleId: seed.module1,
        reason: "targeted",
        conceptIds: [scopeId, closureId],
        status: "ready",
      })
      .returning({ id: practiceSets.id });
    setId = set!.id;
    await addItem(writtenItem("Explain lexical scope.", "lexical-scope"), scopeId, setId, 0);
    await addItem(mcItem("Scope MC one", "lexical-scope"), scopeId, setId, 1);
    await addItem(mcItem("Closure MC one", "closure"), closureId, setId, 2);
    await addItem(mcItem("Closure MC two", "closure"), closureId, setId, 3);
    await addItem(mcItem("Closure MC three", "closure"), closureId, setId, 4);
    practiceOnlyMc = await addItem(mcItem("Closure MC four", "closure"), closureId, setId, 5);
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
  });

  // ── Enrollment ──────────────────────────────────────────────────────────────

  it("nothing is enrolled before a module is mastered, so the queue is empty", async () => {
    const queue = await getReviewQueue({ topicId: seed.topicId, clock: () => now }, db);
    expect(queue).toMatchObject({ enrolledCount: 0, dueCount: 0, nextDueAt: null });
    expect((await masteryOf(scopeId).catch(() => undefined))?.enrolledAt ?? null).toBeNull();
  });

  it("enrolls every module concept in the same transaction as the Pass", async () => {
    // A submitted-ready assessment: one answered item per concept, scored 0.9.
    const [assessment] = await db
      .insert(assessments)
      .values({ moduleId: seed.module1, attemptNumber: 1, status: "in_progress", startedAt: now })
      .returning({ id: assessments.id });
    for (const [position, [slug, conceptId]] of [
      ["lexical-scope", scopeId],
      ["closure", closureId],
    ].entries()) {
      const [activity] = await db
        .insert(activities)
        .values({
          moduleId: seed.module1,
          mode: "assessment",
          payload: writtenItem(`Assessment ${slug}`, slug!) as unknown as Record<string, unknown>,
          difficulty: 1,
          position,
          assessmentId: assessment!.id,
        })
        .returning({ id: activities.id });
      await db.insert(activityConcepts).values({ activityId: activity!.id, conceptId: conceptId! });
      await db.insert(attempts).values({
        activityId: activity!.id,
        response: { text: "x" },
        score: 0.9,
        feedback: {},
        createdAt: now,
      });
      assessmentActivityIds.push(activity!.id);
    }

    const view = await submitAssessment(assessment!.id, deps());
    expect(view.outcome?.outcome).toBe("passed");

    const [mod] = await db.select().from(pathModules).where(eq(pathModules.id, seed.module1));
    expect(mod!.masteredAt).not.toBeNull();
    for (const conceptId of [scopeId, closureId]) {
      const row = await masteryOf(conceptId);
      expect(row.enrolledAt?.toISOString()).toBe(now.toISOString());
      expect(row.stability).toBeGreaterThan(0);
      expect(row.difficulty).toBeGreaterThan(0);
      expect(row.fsrsState).toBe(2);
      expect(row.dueAt!.getTime()).toBeGreaterThan(now.getTime());
      expect(row.lastReviewedAt?.toISOString()).toBe(now.toISOString());
      expect(row.reviewMisses).toBe(0);
      expect(row.needsWorkSince).toBeNull();
    }
  });

  it("the backfill finds nothing to do for concepts already enrolled, and is idempotent", async () => {
    const before = await masteryOf(scopeId);
    expect(await enrollMasteredModules(db, () => at(5), { topicId: seed.topicId })).toBe(0);
    expect(await masteryOf(scopeId)).toEqual(before);
  });

  it("the backfill enrolls a mastered module that has no schedule, then leaves it alone", async () => {
    // Simulate a learner who mastered the module before spaced review existed.
    await db
      .update(conceptMastery)
      .set({
        enrolledAt: null,
        stability: null,
        difficulty: null,
        dueAt: null,
        fsrsState: null,
        lastReviewedAt: at(-3),
        score: 0.85,
      })
      .where(inArray(conceptMastery.conceptId, [scopeId, closureId]));

    expect(await enrollMasteredModules(db, () => at(1), { topicId: seed.topicId })).toBe(2);
    const first = await masteryOf(closureId);
    expect(first.enrolledAt?.toISOString()).toBe(at(1).toISOString());
    // The first interval counts from the last answer, not from the backfill.
    expect(first.lastReviewedAt?.toISOString()).toBe(at(-3).toISOString());
    expect(first.dueAt!.getTime()).toBeGreaterThan(at(-3).getTime());
    expect(first.stability).toBeGreaterThan(0);

    expect(await enrollMasteredModules(db, () => at(2), { topicId: seed.topicId })).toBe(0);
    expect(await masteryOf(closureId)).toEqual(first);
  });

  // ── Queue ───────────────────────────────────────────────────────────────────

  it("reports nothing due with the next review date, and no debt", async () => {
    await setDue(scopeId, at(4));
    await setDue(closureId, at(6));
    now = at(2);
    const queue = await getReviewQueue({ topicId: seed.topicId, clock: () => now }, db);
    expect(queue).toMatchObject({
      enrolledCount: 2,
      dueCount: 0,
      estimatedMinutes: 0,
      openSessionId: null,
    });
    expect(queue.nextDueAt?.toISOString()).toBe(at(4).toISOString());
    expect(queue.debt).toEqual({ overdue: 0, needsWork: 0, total: 0 });
  });

  it("an evening due date is due in the morning; needs-work concepts come first, then most overdue", async () => {
    now = at(10, 8); // 08:00
    await setDue(scopeId, at(10, 22)); // 22:00 the same day: due today
    await setDue(closureId, at(10, 23)); // also due today, but later
    let queue = await getReviewQueue({ topicId: seed.topicId, clock: () => now }, db);
    expect(queue.due.map((c) => c.slug)).toEqual(["lexical-scope", "closure"]);
    expect(queue.debt.overdue).toBe(0);

    await db
      .update(conceptMastery)
      .set({ needsWorkSince: at(9) })
      .where(eq(conceptMastery.conceptId, closureId));
    queue = await getReviewQueue({ topicId: seed.topicId, clock: () => now }, db);
    expect(queue.due.map((c) => c.slug)).toEqual(["closure", "lexical-scope"]);
    expect(queue.debt).toEqual({ overdue: 0, needsWork: 1, total: 1 });
    await db
      .update(conceptMastery)
      .set({ needsWorkSince: null })
      .where(eq(conceptMastery.conceptId, closureId));
  });

  it("counts a concept overdue since before today as review debt", async () => {
    now = at(10, 10);
    await setDue(scopeId, at(8));
    await setDue(closureId, at(10, 22));
    const queue = await getReviewQueue({ topicId: seed.topicId, clock: () => now }, db);
    expect(queue.debt).toEqual({ overdue: 1, needsWork: 0, total: 1 });
    expect(queue.due.find((c) => c.slug === "lexical-scope")?.overdue).toBe(true);
    expect(queue.due.find((c) => c.slug === "closure")?.overdue).toBe(false);
  });

  // ── Session ─────────────────────────────────────────────────────────────────

  let sessionId: string;
  let scopeItem: string;
  let closureItem: string;

  it("starts a session that reuses practice items, never assessment items, written before multiple choice", async () => {
    now = at(10, 10);
    await setDue(scopeId, at(9));
    await setDue(closureId, at(9));
    const started = await startReviewSession({ topicId: seed.topicId }, deps());
    expect(started.resumed).toBe(false);
    sessionId = started.sessionId;

    const session = await getReviewSession(sessionId, { db });
    expect(session).toMatchObject({ total: 2, answered: 0, completedAt: null, summary: null });
    const kinds = new Map(session.items.map((i) => [i.concept.slug, i.view.kind]));
    expect(kinds.get("lexical-scope")).toBe("short_answer"); // written outranks multiple choice
    expect(kinds.get("closure")).toBe("multiple_choice");
    for (const item of session.items) {
      expect(assessmentActivityIds).not.toContain(item.activityId);
      expect(item.module.title).toBeTruthy();
      expect(item.topic.id).toBe(seed.topicId);
    }
    scopeItem = session.items.find((i) => i.concept.slug === "lexical-scope")!.itemId;
    closureItem = session.items.find((i) => i.concept.slug === "closure")!.itemId;

    // Learner views only: no answer, rubric, correct flag or anchors before an attempt.
    const json = JSON.stringify(session);
    for (const secret of [
      '"answer"',
      '"rubric"',
      '"correct"',
      '"anchors"',
      "Right.",
      "model answer",
    ]) {
      expect(json).not.toContain(secret);
    }
  });

  it("starting again resumes the open session", async () => {
    const again = await startReviewSession({ topicId: seed.topicId }, deps());
    expect(again).toEqual({ sessionId, resumed: true });
    const [{ n } = { n: 0 }] = await db
      .select({ n: reviewSessions.plannedCount })
      .from(reviewSessions)
      .where(eq(reviewSessions.id, sessionId));
    expect(n).toBe(2);
  });

  it("a miss counts a lapse and moves the due date; a pass moves it further; each item is answered once", async () => {
    const closureBefore = await masteryOf(closureId);
    const scopeBefore = await masteryOf(scopeId);
    replies = [grade(0.9)];

    const closureActivity = await activityOf(closureItem);
    const wrong = await submitReviewAnswer(
      sessionId,
      closureItem,
      { optionIndex: await optionFor(closureActivity, false) },
      deps(),
    );
    expect(wrong.result.score).toBe(0);
    expect(wrong).toMatchObject({ answered: 1, total: 2, completed: false, summary: null });
    const closureAfter = await masteryOf(closureId);
    expect(closureAfter.lapses).toBe(closureBefore.lapses + 1);
    expect(closureAfter.reviewMisses).toBe(1);
    expect(closureAfter.needsWorkSince).toBeNull();
    expect(closureAfter.lastReviewedAt?.toISOString()).toBe(now.toISOString());
    // Again: back within a day or two.
    expect(closureAfter.dueAt!.getTime() - now.getTime()).toBeLessThanOrEqual(2 * DAY);
    expect(closureAfter.dueAt!.getTime()).toBeGreaterThan(now.getTime());

    const twice = await rejection(
      submitReviewAnswer(
        sessionId,
        closureItem,
        { optionIndex: await optionFor(closureActivity, true) },
        deps(),
      ),
    );
    expect(twice.message).toMatch(/already answered/);

    const good = await submitReviewAnswer(
      sessionId,
      scopeItem,
      { text: "Scope is decided where the function is written." },
      deps(),
    );
    expect(good.result.score).toBeGreaterThanOrEqual(0.7);
    const scopeAfter = await masteryOf(scopeId);
    expect(scopeAfter.reviewMisses).toBe(0);
    expect(scopeAfter.dueAt!.getTime()).toBeGreaterThan(closureAfter.dueAt!.getTime());
    expect(scopeAfter.reps).toBe(scopeBefore.reps + 1);

    // The last answer closes the session and returns the summary.
    expect(good).toMatchObject({ answered: 2, total: 2, completed: true });
    expect(good.summary?.concepts.map((c) => c.name).sort()).toEqual(["Closure", "Lexical scope"]);
    const scopeOutcome = good.summary!.concepts.find((c) => c.name === "Lexical scope")!;
    expect(scopeOutcome.intervalDays).toBeGreaterThanOrEqual(1);
    expect(scopeOutcome.nextDueAt.toISOString()).toBe(scopeAfter.dueAt!.toISOString());
    expect(good.summary!.newlyNeedsWork).toEqual([]);

    const closed = await rejection(
      submitReviewAnswer(sessionId, closureItem, { optionIndex: 0 }, deps()),
    );
    expect(closed.message).toMatch(/already finished|already answered/);
    // The finished session is readable, with results and the summary.
    const view = await getReviewSession(sessionId, { db });
    expect(view.completedAt).not.toBeNull();
    expect(view.items.every((i) => i.result !== null)).toBe(true);
    expect(view.summary?.answered).toBe(2);
  });

  it("a practice answer on an enrolled concept updates the score but not the schedule", async () => {
    const before = await masteryOf(scopeId);
    now = at(10, 15);
    // The written scope item was answered in review; practise with a scope multiple choice.
    const [mc] = await db
      .select({ id: activities.id })
      .from(activities)
      .innerJoin(activityConcepts, eq(activityConcepts.activityId, activities.id))
      .where(
        and(
          eq(activityConcepts.conceptId, scopeId),
          eq(activities.practiceSetId, setId),
          eq(activities.position, 1),
        ),
      );
    await submitAttempt(mc!.id, { optionIndex: 0 }, deps() as never);
    const after = await masteryOf(scopeId);
    expect(after.attempts).toBe(before.attempts + 1);
    expect(after.dueAt?.toISOString()).toBe(before.dueAt?.toISOString());
    expect(after.reps).toBe(before.reps);
    expect(after.lastReviewedAt?.toISOString()).toBe(before.lastReviewedAt?.toISOString());
    expect(after.stability).toBe(before.stability);
    expect(after.fsrsState).toBe(before.fsrsState);
  });

  // ── Lapse rule, needs work, and the gate ────────────────────────────────────

  let flaggedSession: string;

  it("two consecutive review misses flag needs work, and the module and next module stay as they were", async () => {
    // The first miss happened on day 10. Day 11: the concept is due again, and the item it missed
    // is inside the reuse window, so a different one is chosen.
    now = at(11, 12);
    const [missedItem] = await db
      .select({ activityId: reviewItems.activityId })
      .from(reviewItems)
      .where(eq(reviewItems.id, closureItem));
    const started = await startReviewSession({ topicId: seed.topicId }, deps());
    flaggedSession = started.sessionId;
    const session = await getReviewSession(flaggedSession, { db });
    expect(session.items.map((i) => i.concept.slug)).toEqual(["closure"]);
    expect(session.items[0]!.activityId).not.toBe(missedItem!.activityId);

    const before = (
      await db.select().from(pathModules).where(eq(pathModules.id, seed.module1))
    )[0]!;
    const answer = await submitReviewAnswer(
      flaggedSession,
      session.items[0]!.itemId,
      { optionIndex: await optionFor(session.items[0]!.activityId, false) },
      deps(),
    );
    const row = await masteryOf(closureId);
    expect(row.reviewMisses).toBe(2);
    expect(row.needsWorkSince?.toISOString()).toBe(now.toISOString());
    expect(answer.summary?.newlyNeedsWork.map((c) => c.name)).toEqual(["Closure"]);

    // The gate: mastered_at is untouched and module 2 is still open.
    const after = (await db.select().from(pathModules).where(eq(pathModules.id, seed.module1)))[0]!;
    expect(after.masteredAt?.toISOString()).toBe(before.masteredAt?.toISOString());
    expect(await getModuleStateFor(seed.module1, db)).toMatchObject({ state: "mastered" });
    expect(await getModuleStateFor(module2, db)).toEqual({ state: "open", reasons: [] });

    const queue = await getReviewQueue({ topicId: seed.topicId, clock: () => now }, db);
    expect(queue.debt.needsWork).toBe(1);
  });

  it("the module refresher lists the concept and where to re-read; a refresher set is queued on request", async () => {
    const refresher = await getModuleRefresher(seed.module1, db);
    expect(refresher.concepts.map((c) => c.name)).toEqual(["Closure"]);
    expect(refresher.concepts[0]!.reread?.label).toBe("#closure");
    expect(refresher.sets).toEqual([]);

    enqueued.length = 0;
    const { practiceSetId } = await requestRefresherSet(seed.module1, deps());
    const [set] = await db.select().from(practiceSets).where(eq(practiceSets.id, practiceSetId));
    expect(set).toMatchObject({ moduleId: seed.module1, status: "generating" });
    expect(set!.reason).toBe("refresher");
    expect(set!.conceptIds).toEqual([closureId]);
    expect(enqueued).toEqual([{ name: "generate-practice-set", payload: { practiceSetId } }]);

    const second = await rejection(requestRefresherSet(seed.module1, deps()));
    expect(second.message).toMatch(/already being written/);
    await db.delete(practiceSets).where(eq(practiceSets.id, practiceSetId));
  });

  it("an attempt at the mastery threshold clears needs work without moving the due date", async () => {
    const before = await masteryOf(closureId);
    expect(before.needsWorkSince).not.toBeNull();
    // A middling answer does not clear it.
    const [other] = await db
      .select({ id: activities.id })
      .from(activities)
      .innerJoin(activityConcepts, eq(activityConcepts.activityId, activities.id))
      .where(and(eq(activityConcepts.conceptId, closureId), eq(activities.id, practiceOnlyMc)));
    now = at(11, 13);
    await submitAttempt(other!.id, { optionIndex: 1 }, deps() as never); // wrong: 0
    expect((await masteryOf(closureId)).needsWorkSince).not.toBeNull();

    const [fresh] = await db
      .select({ id: activities.id })
      .from(activities)
      .where(and(eq(activities.practiceSetId, setId), eq(activities.position, 4)));
    await submitAttempt(fresh!.id, { optionIndex: 0 }, deps() as never); // right: 1.0
    const after = await masteryOf(closureId);
    expect(after.needsWorkSince).toBeNull();
    expect(after.dueAt?.toISOString()).toBe(before.dueAt?.toISOString());
    expect(after.reps).toBe(before.reps);
    expect(await getModuleRefresher(seed.module1, db)).toMatchObject({ concepts: [] });
    const none = await rejection(requestRefresherSet(seed.module1, deps()));
    expect(none.message).toMatch(/needs a refresher/);
  });

  // ── Atomicity of the attempt hook ───────────────────────────────────────────

  it("afterInsert runs in the attempt's transaction: a throw rolls the attempt and mastery back", async () => {
    const [target] = await db
      .select({ id: activities.id })
      .from(activities)
      .where(and(eq(activities.practiceSetId, setId), eq(activities.position, 3)));
    const beforeMastery = await masteryOf(closureId);
    const beforeAttempts = await db
      .select()
      .from(attempts)
      .where(eq(attempts.activityId, target!.id));
    await expect(
      gradeAndStoreAttempt(
        target!.id,
        { optionIndex: 0 },
        { db, client: new FakeLlmClient([]), model: "fake", clock: () => now },
        {
          afterInsert: async () => {
            throw new Error("boom");
          },
        },
      ),
    ).rejects.toThrow("boom");
    expect(await masteryOf(closureId)).toEqual(beforeMastery);
    expect(await db.select().from(attempts).where(eq(attempts.activityId, target!.id))).toEqual(
      beforeAttempts,
    );
  });

  it("existing callers (no afterInsert) behave as before", async () => {
    const [target] = await db
      .select({ id: activities.id })
      .from(activities)
      .where(and(eq(activities.practiceSetId, setId), eq(activities.position, 3)));
    const result = await gradeAndStoreAttempt(
      target!.id,
      { optionIndex: 0 },
      { db, client: new FakeLlmClient([]), model: "fake", clock: () => now },
    );
    expect(result.score).toBe(1);
  });

  // ── Starved concepts and review sets ────────────────────────────────────────

  it("a concept whose items are all recent or missing is starved, and nothing is generated until asked", async () => {
    now = at(12, 10);
    enqueued.length = 0;
    await setDue(scopeId, at(12, 1));
    await setDue(closureId, at(12, 2));
    // Every closure question was answered inside the 3 day reuse window; scope still has some.
    const closureActivities = await db
      .select({ id: activityConcepts.activityId })
      .from(activityConcepts)
      .where(eq(activityConcepts.conceptId, closureId));
    await db.insert(attempts).values(
      closureActivities.map((a) => ({
        activityId: a.id,
        response: { text: "x" },
        score: 0.5,
        feedback: {},
        createdAt: at(11, 9),
      })),
    );
    const queue = await getReviewQueue({ topicId: seed.topicId, clock: () => now }, db);
    expect(queue.starved.map((c) => c.slug)).toContain("closure");
    expect(queue.dueCount).toBe(2);
    expect(enqueued.filter((e) => e.name === "generate-practice-set")).toHaveLength(0);
  });

  it("requestReviewSet queues one set per module with reason review, and refuses a locked module", async () => {
    enqueued.length = 0;
    const { practiceSetIds } = await requestReviewSet([closureId], deps());
    expect(practiceSetIds).toHaveLength(1);
    const [set] = await db
      .select()
      .from(practiceSets)
      .where(eq(practiceSets.id, practiceSetIds[0]!));
    expect(set!.reason).toBe("review");
    expect(set!.conceptIds).toEqual([closureId]);
    expect(enqueued).toHaveLength(1);
    await db.delete(practiceSets).where(eq(practiceSets.id, practiceSetIds[0]!));

    // Locked: a module-2 concept forced into the schedule (cannot happen through the app).
    const [m2concept] = await db
      .select({ conceptId: moduleConcepts.conceptId })
      .from(moduleConcepts)
      .where(eq(moduleConcepts.moduleId, module2))
      .limit(1);
    await db.update(pathModules).set({ masteredAt: null }).where(eq(pathModules.id, seed.module1));
    await db
      .insert(conceptMastery)
      .values({
        conceptId: m2concept!.conceptId,
        score: 0.9,
        attempts: 1,
        enrolledAt: at(0),
        dueAt: at(1),
      })
      .onConflictDoUpdate({
        target: conceptMastery.conceptId,
        set: { enrolledAt: at(0), dueAt: at(1) },
      });
    const locked = await rejection(requestReviewSet([m2concept!.conceptId], deps()));
    expect(locked.message).toMatch(/locked/i);
    await db
      .update(pathModules)
      .set({ masteredAt: at(0) })
      .where(eq(pathModules.id, seed.module1));
  });

  it("refuses review sets for concepts that are not in review", async () => {
    const [unenrolled] = await db
      .select({ id: concepts.id })
      .from(concepts)
      .where(and(eq(concepts.topicId, seed.topicId), eq(concepts.slug, "closure-cell")));
    expect(unenrolled).toBeUndefined();
    const error = await rejection(
      requestReviewSet(["00000000-0000-4000-8000-000000000000"], deps()),
    );
    expect(error.code).toBe("invalid");
    expect((await rejection(requestReviewSet([], deps()))).code).toBe("invalid");
  });

  it("completing a session early closes it and is idempotent", async () => {
    now = at(14, 10);
    await setDue(scopeId, at(13));
    const started = await startReviewSession({ topicId: seed.topicId }, deps());
    const summary = await completeReviewSession(started.sessionId, { db, clock: () => now });
    expect(summary.answered).toBe(0);
    const again = await completeReviewSession(started.sessionId, { db, clock: () => at(15) });
    expect(again).toEqual(summary);
    const [row] = await db
      .select()
      .from(reviewSessions)
      .where(eq(reviewSessions.id, started.sessionId));
    expect(row!.completedAt?.toISOString()).toBe(at(14, 10).toISOString());
  });
});

describe.skipIf(!dbUp)("the daily limit", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  const now = at(20);

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Review limit fixture");
    await db
      .update(pathModules)
      .set({ masteredAt: at(0) })
      .where(eq(pathModules.id, seed.module1));
    const extra = await db
      .insert(concepts)
      .values(
        Array.from({ length: 31 }, (_, i) => ({
          topicId: seed.topicId,
          slug: `extra-${i}`,
          name: `Extra ${String(i).padStart(2, "0")}`,
          summary: "Filler.",
          difficulty: 1,
        })),
      )
      .returning({ id: concepts.id });
    await db
      .insert(moduleConcepts)
      .values(extra.map((c) => ({ moduleId: seed.module1, conceptId: c.id })));
    await enrollMasteredModules(db, () => at(0), { topicId: seed.topicId });
    const all = await db
      .select({ id: concepts.id })
      .from(concepts)
      .where(eq(concepts.topicId, seed.topicId));
    await db
      .update(conceptMastery)
      .set({ dueAt: at(18) })
      .where(
        inArray(
          conceptMastery.conceptId,
          all.map((c) => c.id),
        ),
      );
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
  });

  it("offers at most REVIEW_DAILY_LIMIT concepts a day but counts all of them as debt", async () => {
    const queue = await getReviewQueue({ topicId: seed.topicId, clock: () => now }, db);
    expect(queue.enrolledCount).toBe(33);
    expect(queue.dueCount).toBe(30);
    expect(queue.debt).toEqual({ overdue: 33, needsWork: 0, total: 33 });
  });
});

afterAll(async () => {
  await pool.end();
});
