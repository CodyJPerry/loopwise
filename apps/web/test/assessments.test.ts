// Mastery-gate lifecycle against real Postgres: locked modules, readiness, starting an assessment,
// answering without grade leakage, Not Yet (cooldown, prescription, retake rules), Pass and
// sticky unlocks. The fake client replaces only the grading model; the job queue is a spy and
// the generation handler's work (writing assessment items) is simulated by direct inserts, so
// nothing here depends on the worker. Skipped when Postgres is unreachable.
import type { QuizItem } from "contracts";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  conceptMastery,
  concepts,
  learningTopics,
  pathModules,
  practiceSets,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { generateModuleQuiz, getLearningPath } from "@/server/services/generation";
import {
  answerAssessmentItem,
  answerGuard,
  getAssessment,
  getModuleProgress,
  getModuleStateFor,
  requestPracticeSet,
  startAssessment,
  submitAssessment,
  type AssessmentDeps,
} from "@/server/services/assessments";
import { submitAttempt } from "@/server/services/attempts";
import { getTopicMastery } from "@/server/services/mastery";
import { getPracticeSet, listPracticeSets } from "@/server/services/practice-sets";
import { gradeAndStoreAttempt } from "@/server/services/attempts";
import { initialPracticeActivities, practiceSetActivities } from "@/server/db/scopes";
import { getModuleQuiz } from "@/server/services/quizzes";
import { getTopicStatus } from "@/server/services/status";
import { FakeLlmClient } from "./helpers/fake-llm";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[assessments.test] Postgres is not reachable; skipping integration tests.");
}

const grade = (score: number) => ({
  score,
  feedback: score >= 0.7 ? "Good." : "Not quite.",
  concepts_shown: [],
  concepts_missed: [],
  ...(score < 0.7 ? { reread: { chunk_id: "c1", label: "#closure" } } : {}),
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

describe.skipIf(!dbUp)("assessment lifecycle", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let module2: string;
  let scopeId: string;
  let closureId: string;
  let writtenScopeActivity: string;
  let closureActivity: string; // written item for closure, in a practice set
  let practiceSetId: string;

  let now = new Date("2026-12-10T10:00:00Z");
  const enqueued: { name: string; payload: Record<string, unknown> }[] = [];
  const deps = (replies: unknown[] = []): AssessmentDeps => ({
    db,
    clock: () => now,
    enqueue: async (name, payload) => {
      enqueued.push({ name, payload: payload as Record<string, unknown> });
    },
    client: new FakeLlmClient(replies),
    model: "fake-sonnet",
  });

  const item = (prompt: string, slug: string): QuizItem =>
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

  /** Simulates the generate-assessment handler: writes items and moves the row to in_progress. */
  async function writeAssessment(assessmentId: string, items: QuizItem[]) {
    const conceptBySlug = new Map([
      ["lexical-scope", scopeId],
      ["closure", closureId],
    ]);
    const [row] = await db.select().from(assessments).where(eq(assessments.id, assessmentId));
    const ids: string[] = [];
    for (const [position, payload] of items.entries()) {
      const [activity] = await db
        .insert(activities)
        .values({
          moduleId: row!.moduleId,
          mode: "assessment",
          payload: payload as unknown as Record<string, unknown>,
          difficulty: 1,
          position,
          assessmentId,
        })
        .returning({ id: activities.id });
      await db
        .insert(activityConcepts)
        .values({ activityId: activity!.id, conceptId: conceptBySlug.get(payload.concepts[0]!)! });
      ids.push(activity!.id);
    }
    await db
      .update(assessments)
      .set({ status: "in_progress", startedAt: now })
      .where(eq(assessments.id, assessmentId));
    return ids;
  }

  const insertAttempt = (activityId: string, at: Date, score = 1) =>
    db
      .insert(attempts)
      .values({ activityId, response: { text: "x" }, score, feedback: {}, createdAt: at });

  const setMastery = (conceptId: string, score: number) =>
    db
      .insert(conceptMastery)
      .values({ conceptId, score, attempts: 3 })
      .onConflictDoUpdate({ target: conceptMastery.conceptId, set: { score } });

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Assessments fixture");
    const path = await getLearningPath(seed.topicId);
    module2 = path.modules[1]!.id;
    const conceptRows = await db.select().from(concepts).where(eq(concepts.topicId, seed.topicId));
    scopeId = conceptRows.find((c) => c.slug === "lexical-scope")!.id;
    closureId = conceptRows.find((c) => c.slug === "closure")!.id;

    const quizRows = await db
      .select()
      .from(activities)
      .where(eq(activities.moduleId, seed.module1))
      .orderBy(asc(activities.position));
    writtenScopeActivity = quizRows.find(
      (r) => (r.payload as unknown as QuizItem).kind === "short_answer",
    )!.id;

    // A prescription-style practice set holding a written item for closure.
    const [set] = await db
      .insert(practiceSets)
      .values({
        moduleId: seed.module1,
        reason: "targeted",
        conceptIds: [closureId],
        status: "ready",
      })
      .returning({ id: practiceSets.id });
    practiceSetId = set!.id;
    const [act] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: item("Explain closures in your own words.", "closure") as unknown as Record<
          string,
          unknown
        >,
        difficulty: 1,
        position: 0,
        practiceSetId,
      })
      .returning({ id: activities.id });
    closureActivity = act!.id;
    await db.insert(activityConcepts).values({ activityId: closureActivity, conceptId: closureId });
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pool.end();
  });

  // ── Locked modules ──────────────────────────────────────────────────────────

  it("opens module 1 and locks module 2 with a plain reason", async () => {
    expect(await getModuleStateFor(seed.module1)).toEqual({ state: "open", reasons: [] });
    expect(await getModuleStateFor(module2)).toEqual({
      state: "locked",
      reasons: [
        'Pass the "What a closure is" assessment first',
        // Module 2 concepts build on "Closure"; listed once however many of them need it.
        'Master the prerequisite concept "Closure" first',
      ],
    });
    const path = await getLearningPath(seed.topicId);
    expect(path.modules.map((m) => [m.position, m.state])).toEqual([
      [1, "open"],
      [2, "locked"],
    ]);
    const status = await getTopicStatus(seed.topicId);
    expect(status.modules.map((m) => m.state)).toEqual(["open", "locked"]);
    expect(status.modules[1]!.reasons).toHaveLength(2);
  });

  it("refuses every entry point for a locked module, server-side", async () => {
    const [act] = await db
      .insert(activities)
      .values({
        moduleId: module2,
        mode: "quiz",
        payload: item("Locked question", "closure") as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 0,
      })
      .returning({ id: activities.id });

    const refusals = await Promise.all([
      rejection(generateModuleQuiz(module2, {}, db)),
      rejection(getModuleQuiz(module2, db)),
      rejection(submitAttempt(act!.id, { text: "x" }, deps() as never)),
      rejection(startAssessment(module2, deps())),
      rejection(requestPracticeSet(module2, undefined, deps())),
    ]);
    for (const error of refusals) {
      expect(error.message).toContain('Pass the "What a closure is" assessment first');
    }
    expect(enqueued).toHaveLength(0);
  });

  // ── Readiness ───────────────────────────────────────────────────────────────

  it("refuses to start an assessment until every concept meets the mastery rule", async () => {
    const error = await rejection(startAssessment(seed.module1, deps()));
    expect(error.message).toMatch(/cannot start the assessment yet/i);
    expect(error.message).toMatch(/not mastered yet/);

    const progress = await getModuleProgress(seed.module1, deps());
    expect(progress.readiness.ready).toBe(false);
    expect(progress.canStartAssessment.allowed).toBe(false);
    expect(progress.concepts.map((c) => c.slug).sort()).toEqual(["closure", "lexical-scope"]);
    expect(enqueued).toHaveLength(0);
  });

  async function makeReady() {
    for (const [activityId, days] of [
      [writtenScopeActivity, ["2026-12-08T15:00:00Z", "2026-12-09T15:00:00Z"]],
      [closureActivity, ["2026-12-08T16:00:00Z", "2026-12-09T16:00:00Z"]],
    ] as const) {
      for (const day of days) await insertAttempt(activityId, new Date(day));
    }
    await setMastery(scopeId, 0.9);
    await setMastery(closureId, 0.9);
  }

  it("allows the assessment once concepts are mastered, and reports why not before", async () => {
    await makeReady();
    const progress = await getModuleProgress(seed.module1, deps());
    expect(progress.readiness).toEqual({ ready: true, missing: [] });
    expect(progress.canStartAssessment).toEqual({ allowed: true, reasons: [] });
  });

  // ── Start ───────────────────────────────────────────────────────────────────

  let first: { assessmentId: string };
  let firstItems: string[];

  it("marks the row failed when the job cannot be queued, then allows a new start", async () => {
    const broken = deps();
    broken.enqueue = async () => {
      throw new Error("boss down");
    };
    const error = await rejection(startAssessment(seed.module1, broken));
    expect(error.code).toBe("unavailable");
    const rows = await db.select().from(assessments).where(eq(assessments.moduleId, seed.module1));
    expect(rows.map((r) => r.status)).toEqual(["failed"]);
  });

  it("starts an assessment: row generating, job queued, no second active one", async () => {
    first = await startAssessment(seed.module1, deps());
    expect(enqueued).toEqual([
      { name: "generate-assessment", payload: { assessmentId: first.assessmentId } },
    ]);
    const [row] = await db.select().from(assessments).where(eq(assessments.id, first.assessmentId));
    expect(row).toMatchObject({ status: "generating", attemptNumber: 2 });

    const again = await rejection(startAssessment(seed.module1, deps()));
    expect(again.message).toMatch(/already in progress/);
  });

  it("refuses answers while the assessment is still generating", async () => {
    const error = await rejection(
      answerAssessmentItem(first.assessmentId, seed.module1, { text: "x" }, deps()),
    );
    expect(error.message).toMatch(/still being written/);
  });

  // ── In progress ─────────────────────────────────────────────────────────────

  it("shows an in-progress assessment without answers, rubrics or scores", async () => {
    firstItems = await writeAssessment(first.assessmentId, [
      item("Scope question A", "lexical-scope"),
      item("Scope question B", "lexical-scope"),
      item("Closure question C", "closure"),
      item("Closure question D", "closure"),
    ]);
    const view = await getAssessment(first.assessmentId, deps());
    expect(view).toMatchObject({ status: "in_progress", total: 4, answered: 0 });
    const json = JSON.stringify(view);
    for (const secret of [
      '"answer"',
      '"rubric"',
      '"score"',
      '"feedback"',
      '"correct"',
      "model answer",
    ]) {
      expect(json.toLowerCase()).not.toContain(secret.toLowerCase());
    }
    expect(view.outcome).toBeUndefined();
    expect(view.items.every((i) => i.result === undefined && !i.answered)).toBe(true);
  });

  it("refuses assessment items through the practice path", async () => {
    const error = await rejection(
      submitAttempt(firstItems[0]!, { text: "x" }, deps([grade(1)]) as never),
    );
    expect(error.message).toMatch(/assessment page/);
  });

  it("saves an answer, leaves mastery and progress untouched, and returns no grade; refuses repeats and strangers", async () => {
    const snapshot = async () => ({
      mastery: await db
        .select()
        .from(conceptMastery)
        .where(inArray(conceptMastery.conceptId, [scopeId, closureId]))
        .orderBy(asc(conceptMastery.conceptId)),
      progress: JSON.stringify(await getModuleProgress(seed.module1, deps())),
      topicMastery: JSON.stringify(await getTopicMastery(seed.topicId, db)),
    });
    const before = await snapshot();
    const result = await answerAssessmentItem(
      first.assessmentId,
      firstItems[0]!,
      { text: "Scope is decided where the function is written." },
      deps([grade(1)]),
    );
    expect(result).toEqual({ saved: true, answered: 1, total: 4 });
    expect(Object.keys(result).sort()).toEqual(["answered", "saved", "total"]);

    // D1: an in-progress answer must not be readable through mastery, readiness evidence
    // (scores, days, written counts) or the topic mastery list.
    expect(await snapshot()).toEqual(before);

    const twice = await rejection(
      answerAssessmentItem(first.assessmentId, firstItems[0]!, { text: "again" }, deps([grade(1)])),
    );
    expect(twice.message).toMatch(/already answered/);

    const stranger = await rejection(
      answerAssessmentItem(first.assessmentId, closureActivity, { text: "x" }, deps([grade(1)])),
    );
    expect(stranger.message).toMatch(/not part of this assessment/);

    const view = await getAssessment(first.assessmentId, deps());
    expect(view.answered).toBe(1);
    expect(JSON.stringify(view)).not.toContain('"score"');
  });

  it("refuses a practice set of a locked module", async () => {
    const [set] = await db
      .insert(practiceSets)
      .values({ moduleId: module2, reason: "targeted", conceptIds: [], status: "ready" })
      .returning({ id: practiceSets.id });
    const error = await rejection(getPracticeSet(set!.id, db));
    expect(error.message).toContain('Pass the "What a closure is" assessment first');
  });

  it("refuses to submit with unanswered questions", async () => {
    const error = await rejection(submitAssessment(first.assessmentId, deps()));
    expect(error.message).toMatch(/3 questions are still unanswered/);
  });

  // ── Not Yet ─────────────────────────────────────────────────────────────────

  it("submits as Not Yet: cooldown, deterministic prescription, prescription practice set queued", async () => {
    enqueued.length = 0;
    await answerAssessmentItem(
      first.assessmentId,
      firstItems[1]!,
      { text: "ok" },
      deps([grade(1)]),
    );
    await answerAssessmentItem(
      first.assessmentId,
      firstItems[2]!,
      { text: "no" },
      deps([grade(0.2)]),
    );
    await answerAssessmentItem(
      first.assessmentId,
      firstItems[3]!,
      { text: "no" },
      deps([grade(0.2)]),
    );

    now = new Date("2026-12-10T11:00:00Z");
    const masteryAttempts = async () =>
      (
        await db
          .select({ attempts: conceptMastery.attempts })
          .from(conceptMastery)
          .where(inArray(conceptMastery.conceptId, [scopeId, closureId]))
      ).reduce((n, r) => n + r.attempts, 0);
    const attemptsBeforeSubmit = await masteryAttempts();
    const view = await submitAssessment(first.assessmentId, deps());
    // Hand-in applies mastery for all 4 answers, exactly once, even if submitted again.
    expect(await masteryAttempts()).toBe(attemptsBeforeSubmit + 4);
    await submitAssessment(first.assessmentId, deps());
    expect(await masteryAttempts()).toBe(attemptsBeforeSubmit + 4);
    expect(view.status).toBe("not_yet");
    expect(view.outcome!.outcome).toBe("not_yet");
    expect(view.outcome!.overall).toBeCloseTo(0.6);
    expect(view.outcome!.weakConcepts).toEqual(["closure"]);
    expect(view.retakeAvailableAt!.toISOString()).toBe("2026-12-11T11:00:00.000Z");

    // Results with the reveal appear only now.
    expect(view.items.every((i) => i.result !== undefined)).toBe(true);
    expect(view.items[2]!.result!.reveal.answer).toBe("The model answer.");

    const prescription = view.outcome!.prescription!;
    expect(prescription.weakConcepts).toHaveLength(1);
    expect(prescription.weakConcepts[0]).toMatchObject({
      slug: "closure",
      newWrittenAttempts: 0,
      done: false,
    });
    expect(prescription.weakConcepts[0]!.explainPrompt).toContain("explain");
    expect(prescription.weakConcepts[0]!.reread.length).toBeGreaterThan(0);
    expect(prescription.complete).toBe(false);
    expect(prescription.practiceSet?.status).toBe("generating");

    const [set] = await db
      .select()
      .from(practiceSets)
      .where(eq(practiceSets.id, prescription.practiceSet!.id));
    expect(set).toMatchObject({
      reason: "prescription",
      assessmentId: first.assessmentId,
      conceptIds: [closureId],
    });
    expect(enqueued).toEqual([
      { name: "generate-practice-set", payload: { practiceSetId: set!.id } },
    ]);

    // Submitting again is idempotent and queues nothing more.
    const again = await submitAssessment(first.assessmentId, deps());
    expect(again.status).toBe("not_yet");
    expect(enqueued).toHaveLength(1);
  });

  it("keeps the module open and blocks a retake during the cooldown, before the prescription is done, and while not ready", async () => {
    expect(await getModuleStateFor(seed.module1)).toEqual({ state: "open", reasons: [] });
    const error = await rejection(startAssessment(seed.module1, deps()));
    expect(error.message).toMatch(/The retake opens in 24 h/);
    expect(error.message).toMatch(/Write a new answer about/);
    expect(error.message).toMatch(/not mastered yet/);

    // Cooldown over, but nothing else has changed.
    now = new Date("2026-12-11T11:00:00Z");
    const later = await rejection(startAssessment(seed.module1, deps()));
    expect(later.message).not.toMatch(/retake opens/);
    expect(later.message).toMatch(/Write a new answer about/);

    const progress = await getModuleProgress(seed.module1, deps());
    expect(progress.retake).toMatchObject({ allowed: false });
    expect(progress.retake!.prescription).toEqual([
      expect.objectContaining({ name: expect.any(String), newWrittenAttempts: 0, done: false }),
    ]);
  });

  it("requests targeted practice for the not-ready concepts, one set at a time", async () => {
    const progress = await getModuleProgress(seed.module1, deps());
    // The prescription set is still generating, so a new one is refused.
    const busy = await rejection(requestPracticeSet(seed.module1, undefined, deps()));
    expect(busy.message).toMatch(/already being written/);

    // The handler finishes the prescription set.
    const prescriptionSet = progress.practiceSets.find((s) => s.reason === "prescription")!;
    await db
      .update(practiceSets)
      .set({ status: "ready" })
      .where(eq(practiceSets.id, prescriptionSet.id));

    enqueued.length = 0;
    const requested = await requestPracticeSet(seed.module1, undefined, deps());
    const [row] = await db
      .select()
      .from(practiceSets)
      .where(eq(practiceSets.id, requested.practiceSetId));
    expect(row).toMatchObject({
      reason: "targeted",
      status: "generating",
      conceptIds: [closureId],
    });
    expect(row!.assessmentId).toBeNull();
    expect(enqueued).toEqual([
      { name: "generate-practice-set", payload: { practiceSetId: requested.practiceSetId } },
    ]);
    await db
      .update(practiceSets)
      .set({ status: "ready" })
      .where(eq(practiceSets.id, requested.practiceSetId));

    const foreign = await rejection(requestPracticeSet(seed.module1, [module2], deps()));
    expect(foreign.message).toMatch(/not part of this module/);
  });

  it("allows the retake once the cooldown passed, the prescription was answered and concepts are ready", async () => {
    // Prescription work: a graded written answer on the weak concept, after the Not Yet.
    now = new Date("2026-12-11T12:00:00Z");
    await submitAttempt(
      closureActivity,
      { text: "A closure keeps live references." },
      deps([grade(1)]) as never,
    );
    // Fully recover the scores (computeMastery is the owner's; the rule is what is under test).
    await setMastery(scopeId, 0.9);
    await setMastery(closureId, 0.9);

    const progress = await getModuleProgress(seed.module1, deps());
    expect(progress.retake).toMatchObject({ allowed: true, reasons: [] });
    expect(progress.canStartAssessment.allowed).toBe(true);

    enqueued.length = 0;
    const second = await startAssessment(seed.module1, deps());
    expect(enqueued).toEqual([
      { name: "generate-assessment", payload: { assessmentId: second.assessmentId } },
    ]);
    const [row] = await db
      .select()
      .from(assessments)
      .where(eq(assessments.id, second.assessmentId));
    expect(row!.attemptNumber).toBe(3); // 1 failed to queue, 2 Not Yet, 3 this retake

    // ── Pass ──
    const ids = await writeAssessment(second.assessmentId, [
      item("Fresh scope question", "lexical-scope"),
      item("Fresh closure question", "closure"),
    ]);
    for (const id of ids) {
      await answerAssessmentItem(
        second.assessmentId,
        id,
        { text: "strong answer" },
        deps([grade(0.9)]),
      );
    }
    enqueued.length = 0;
    now = new Date("2026-12-11T13:00:00Z");
    const view = await submitAssessment(second.assessmentId, deps());
    expect(view.status).toBe("passed");
    expect(view.outcome).toMatchObject({ outcome: "passed", prescription: null, retake: null });
    expect(enqueued).toHaveLength(0);

    const [mod] = await db.select().from(pathModules).where(eq(pathModules.id, seed.module1));
    expect(mod!.masteredAt!.toISOString()).toBe("2026-12-11T13:00:00.000Z");
    expect(await getModuleStateFor(seed.module1)).toEqual({ state: "mastered", reasons: [] });
    expect(await getModuleStateFor(module2)).toEqual({ state: "open", reasons: [] });
  });

  it("keeps unlocks sticky when concept scores later drop, and refuses re-assessing a mastered module", async () => {
    await setMastery(scopeId, 0.1);
    await setMastery(closureId, 0.1);
    expect(await getModuleStateFor(seed.module1)).toEqual({ state: "mastered", reasons: [] });
    expect(await getModuleStateFor(module2)).toEqual({ state: "open", reasons: [] });

    const error = await rejection(startAssessment(seed.module1, deps()));
    expect(error.message).toMatch(/already mastered/);

    // Module 2 is open now, so practice requests are no longer refused as locked.
    const open = await getModuleProgress(module2, deps());
    expect(open.state).toBe("open");
  });

  it("lists the assessment history with outcomes", async () => {
    const progress = await getModuleProgress(seed.module1, deps());
    expect(progress.assessments.map((a) => [a.attemptNumber, a.status, a.outcome])).toEqual([
      [1, "failed", null],
      [2, "not_yet", "not_yet"],
      [3, "passed", "passed"],
    ]);
    expect(progress.activeAssessmentId).toBeNull();
    expect(progress.retake).toBeNull(); // mastered modules show no retake
  });

  it("never lets a stray attempt row on an assessment item appear in practice reads", async () => {
    const quiz = await getModuleQuiz(seed.module1, db);
    const assessmentActivityIds = new Set(
      (
        await db
          .select({ id: activities.id })
          .from(activities)
          .where(and(eq(activities.moduleId, seed.module1), eq(activities.mode, "assessment")))
      ).map((r) => r.id),
    );
    // getModuleQuiz filtering belongs to the generation task; this guards the contract once it lands.
    const leaked = quiz.items.filter((i) => assessmentActivityIds.has(i.activityId));
    expect(leaked).toEqual([]);
  });

  it("keeps planted assessment items out of practice sets, the path and the status counts", async () => {
    const practiceActivityCount = async (filter: SQL) =>
      (
        await db
          .select({ id: activities.id })
          .from(activities)
          .where(and(eq(activities.moduleId, seed.module1), filter))
      ).length;
    const expectedQuizItems = await practiceActivityCount(initialPracticeActivities());
    const expectedSetItems = await practiceActivityCount(practiceSetActivities(practiceSetId));

    // Plant an assessment item with an attempt row, as a real submitted assessment has.
    const [planted] = await db
      .insert(assessments)
      .values({ moduleId: seed.module1, attemptNumber: 99, status: "failed" })
      .returning({ id: assessments.id });
    const [act] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "assessment",
        payload: item("Planted assessment question", "closure") as unknown as Record<
          string,
          unknown
        >,
        difficulty: 1,
        position: 0,
        assessmentId: planted!.id,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: act!.id, conceptId: closureId });
    await insertAttempt(act!.id, new Date("2026-12-09T10:00:00Z"));

    const set = await getPracticeSet(practiceSetId, db);
    expect(set.items.map((i) => i.activityId)).not.toContain(act!.id);
    expect(set.items).toHaveLength(expectedSetItems);

    const modules = (await getLearningPath(seed.topicId)).modules;
    expect(modules.find((m) => m.id === seed.module1)!.itemCount).toBe(expectedQuizItems);

    const status = await getTopicStatus(seed.topicId);
    expect(status.modules.find((m) => m.id === seed.module1)!.activityCount).toBe(
      expectedQuizItems,
    );
    const listed = (await listPracticeSets(seed.module1, db)).find((s) => s.id === practiceSetId);
    expect(listed!.itemCount).toBe(expectedSetItems);

    await db.delete(assessments).where(eq(assessments.id, planted!.id));
  });

  it("saves exactly one of two parallel answers to the same assessment item", async () => {
    const other = await seedTopicWithQuiz(db, "Parallel answers fixture");
    try {
      const [row] = await db
        .insert(assessments)
        .values({
          moduleId: other.module1,
          attemptNumber: 1,
          status: "in_progress",
          startedAt: now,
        })
        .returning({ id: assessments.id });
      const ids: string[] = [];
      for (const position of [0, 1]) {
        const [a] = await db
          .insert(activities)
          .values({
            moduleId: other.module1,
            mode: "assessment",
            payload: item(`Parallel question ${position}`, "closure") as unknown as Record<
              string,
              unknown
            >,
            difficulty: 1,
            position,
            assessmentId: row!.id,
          })
          .returning({ id: activities.id });
        await db.insert(activityConcepts).values({ activityId: a!.id, conceptId: closureId });
        ids.push(a!.id);
      }
      const attemptCount = async (activityId: string) =>
        (
          await db
            .select({ id: attempts.id })
            .from(attempts)
            .where(eq(attempts.activityId, activityId))
        ).length;

      // Through the service: two simultaneous answers, one saved.
      const viaService = await Promise.allSettled([
        answerAssessmentItem(row!.id, ids[0]!, { text: "first" }, deps([grade(1)])),
        answerAssessmentItem(row!.id, ids[0]!, { text: "second" }, deps([grade(1)])),
      ]);
      expect(viaService.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await attemptCount(ids[0]!)).toBe(1);

      // The database guard alone (as two processes would race it, past the in-process check).
      const gradeDeps = (replies: unknown[]) => ({
        db,
        client: new FakeLlmClient(replies),
        model: "fake",
        clock: () => now,
      });
      const viaGuard = await Promise.allSettled(
        ["a", "b"].map((text) =>
          gradeAndStoreAttempt(ids[1]!, { text }, gradeDeps([grade(1)]), {
            applyMastery: false,
            guard: answerGuard(row!.id, ids[1]!),
          }),
        ),
      );
      expect(viaGuard.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const loser = viaGuard.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect((loser.reason as ServiceError).message).toMatch(/already answered/);
      expect(await attemptCount(ids[1]!)).toBe(1);
    } finally {
      await db.delete(learningTopics).where(eq(learningTopics.id, other.topicId));
    }
  });
});
