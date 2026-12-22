// Programs wired into the learning gates, against real Postgres: a locked course locks its
// modules, and passing the last module of a course completes it in the same request, which opens
// the next course. The fake client replaces only the grading model; the generate-assessment
// handler is simulated by direct inserts. Fixtures are scoped by id and deleted afterwards.
// Skipped when Postgres is unreachable.
import type { QuizItem } from "contracts";
import { asc, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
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
  programCourses,
  programs,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import {
  answerAssessmentItem,
  getModuleStateFor,
  startAssessment,
  submitAssessment,
  type AssessmentDeps,
} from "@/server/services/assessments";
import { getLearningPath } from "@/server/services/generation";
import { createProgram, getProgram, listStartableCourses } from "@/server/services/programs";
import { FakeLlmClient } from "./helpers/fake-llm";
import { seedMetProject } from "./helpers/projects";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[programs-integration.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const programIds: string[] = [];
const topicIds: string[] = [];

async function rejection(promise: Promise<unknown>): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

async function newProgram(titles: string[]) {
  const { programId } = await createProgram({
    title: `Integration ${run}`,
    subject: `integ${run}`,
    depth: "working",
    courses: titles.map((title) => ({ title: `${title} ${run}` })),
  });
  programIds.push(programId);
  return getProgram(programId);
}

const link = (courseId: string, topicId: string) =>
  db.update(programCourses).set({ topicId }).where(eq(programCourses.id, courseId));

describe.skipIf(!dbUp)("programs in the gates", () => {
  afterAll(async () => {
    for (const id of programIds) await db.delete(programs).where(eq(programs.id, id));
    for (const id of topicIds) await db.delete(learningTopics).where(eq(learningTopics.id, id));
    await pool.end();
  });

  it("locks every module of a course whose previous course is not completed", async () => {
    const seed = await seedTopicWithQuiz(db, `Locked course topic ${run}`);
    topicIds.push(seed.topicId);
    const program = await newProgram(["Gate A", "Gate B"]);
    // Hand-linked, as if course 2 had been started early (the start service would refuse it).
    await link(program.courses[1]!.id, seed.topicId);

    const reason = `Finish Course 1: Gate A ${run} first.`;
    expect(await getModuleStateFor(seed.module1)).toEqual({ state: "locked", reasons: [reason] });
    const path = await getLearningPath(seed.topicId);
    expect(path.modules.map((m) => [m.state, m.reasons])).toEqual(
      path.modules.map(() => ["locked", [reason]]),
    );
    const refused = await rejection(
      startAssessment(seed.module1, {
        db,
        clock: () => new Date("2026-12-10T10:00:00Z"),
        enqueue: async () => undefined,
        client: new FakeLlmClient([]),
        model: "fake",
      }),
    );
    expect(refused.message).toContain(reason);

    // Course 1 completing opens the course's modules again.
    await db
      .update(programCourses)
      .set({ completedAt: new Date() })
      .where(eq(programCourses.id, program.courses[0]!.id));
    expect((await getModuleStateFor(seed.module1)).state).toBe("open");
  });

  it("does not touch the gates of a topic that is not a course", async () => {
    const seed = await seedTopicWithQuiz(db, `Plain gate topic ${run}`);
    topicIds.push(seed.topicId);
    expect(await getModuleStateFor(seed.module1)).toEqual({ state: "open", reasons: [] });
  });

  it("passing the last module completes the course and opens the next in the same request", async () => {
    const seed = await seedTopicWithQuiz(db, `Course one topic ${run}`);
    topicIds.push(seed.topicId);
    // Keep the course to a single module so the one Pass is the last.
    const original = await getLearningPath(seed.topicId);
    for (const extra of original.modules.slice(1)) {
      await db.delete(pathModules).where(eq(pathModules.id, extra.id));
    }
    const program = await newProgram(["Course one", "Course two", "Course three"]);
    await link(program.courses[0]!.id, seed.topicId);
    // Every ordinary course also needs a Met project; this test is about the Pass.
    await seedMetProject(db, program.courses[0]!.id);
    expect((await getProgram(program.id)).courses.map((c) => c.state)).toEqual([
      "in-progress",
      "locked",
      "locked",
    ]);

    let now = new Date("2026-12-10T10:00:00Z");
    const deps = (replies: unknown[] = []): AssessmentDeps => ({
      db,
      clock: () => now,
      enqueue: async () => undefined,
      client: new FakeLlmClient(replies),
      model: "fake-sonnet",
    });
    const grade = (score: number) => ({
      score,
      feedback: "Good.",
      concepts_shown: [],
      concepts_missed: [],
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

    const conceptRows = await db.select().from(concepts).where(eq(concepts.topicId, seed.topicId));
    const scopeId = conceptRows.find((c) => c.slug === "lexical-scope")!.id;
    const closureId = conceptRows.find((c) => c.slug === "closure")!.id;

    // Make both concepts ready: written answers on two days and a high score.
    const quizRows = await db
      .select()
      .from(activities)
      .where(eq(activities.moduleId, seed.module1))
      .orderBy(asc(activities.position));
    const writtenScope = quizRows.find(
      (r) => (r.payload as unknown as QuizItem).kind === "short_answer",
    )!.id;
    const [set] = await db
      .insert(practiceSets)
      .values({
        moduleId: seed.module1,
        reason: "targeted",
        conceptIds: [closureId],
        status: "ready",
      })
      .returning({ id: practiceSets.id });
    const [closureAct] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        mode: "quiz",
        payload: item("Explain closures.", "closure") as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 0,
        practiceSetId: set!.id,
      })
      .returning({ id: activities.id });
    await db.insert(activityConcepts).values({ activityId: closureAct!.id, conceptId: closureId });
    for (const [activityId, days] of [
      [writtenScope, ["2026-12-08T15:00:00Z", "2026-12-09T15:00:00Z"]],
      [closureAct!.id, ["2026-12-08T16:00:00Z", "2026-12-09T16:00:00Z"]],
    ] as const) {
      for (const day of days) {
        await db.insert(attempts).values({
          activityId,
          response: { text: "x" },
          score: 1,
          feedback: {},
          createdAt: new Date(day),
        });
      }
    }
    for (const conceptId of [scopeId, closureId]) {
      await db
        .insert(conceptMastery)
        .values({ conceptId, score: 0.9, attempts: 3 })
        .onConflictDoUpdate({ target: conceptMastery.conceptId, set: { score: 0.9 } });
    }

    // Before the Pass: course 1 is not completed and course 2 stays locked.
    expect((await getProgram(program.id)).courses.map((c) => c.state)).toEqual([
      "in-progress",
      "locked",
      "locked",
    ]);

    const { assessmentId } = await startAssessment(seed.module1, deps());
    const itemIds: string[] = [];
    for (const [position, payload] of [
      item("Scope question", "lexical-scope"),
      item("Closure question", "closure"),
    ].entries()) {
      const [activity] = await db
        .insert(activities)
        .values({
          moduleId: seed.module1,
          mode: "assessment",
          payload: payload as unknown as Record<string, unknown>,
          difficulty: 1,
          position,
          assessmentId,
        })
        .returning({ id: activities.id });
      await db.insert(activityConcepts).values({
        activityId: activity!.id,
        conceptId: payload.concepts[0] === "closure" ? closureId : scopeId,
      });
      itemIds.push(activity!.id);
    }
    await db
      .update(assessments)
      .set({ status: "in_progress", startedAt: now })
      .where(eq(assessments.id, assessmentId));
    for (const id of itemIds) {
      await answerAssessmentItem(assessmentId, id, { text: "strong" }, deps([grade(0.9)]));
    }

    now = new Date("2026-12-10T12:00:00Z");
    const view = await submitAssessment(assessmentId, deps());
    expect(view.status).toBe("passed");

    // The very next read, with no other action in between, sees course 2 ready.
    const after = await getProgram(program.id);
    expect(after.courses.map((c) => c.state)).toEqual(["completed", "ready", "locked"]);
    expect(after.courses[0]!.completedAt?.toISOString()).toBe("2026-12-10T12:00:00.000Z");
    expect(after.completedCount).toBe(1);
    expect(after.current).toMatchObject({ position: 2, state: "ready" });
    expect(
      (await listStartableCourses()).some(
        (c) => c.programId === program.id && c.courseId === after.courses[1]!.id,
      ),
    ).toBe(true);

    // Submitting again changes nothing (the Pass is sticky and the completion is written once).
    await submitAssessment(assessmentId, deps());
    const again = await getProgram(program.id);
    expect(again.courses[0]!.completedAt?.toISOString()).toBe("2026-12-10T12:00:00.000Z");
  });
});
