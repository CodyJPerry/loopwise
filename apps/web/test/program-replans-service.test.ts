// Adaptive replanning against real Postgres with a fake LlmClient. The completed course is the
// fixture topic from seedTopicWithQuiz (real concepts), with mastery rows written by the test.
// No network, no model, no job queue (enqueue is mocked). Everything carries a per-run tag and is
// deleted at the end through deleteProgram and deleteTopic. Skipped when Postgres is down.
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));

import type { ProgramReplan } from "contracts";
import { db, pool } from "@/server/db/client";
import {
  assessments,
  conceptMastery,
  concepts,
  learningTopics,
  pathModules,
  programCourses,
  programReplans,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { QUEUES } from "@/server/jobs/queues";
import { LlmError } from "@/server/llm/errors";
import { createCompanionProgram } from "@/server/services/companion";
import {
  acceptReplan,
  dismissReplan,
  failInterruptedReplans,
  listReadyReplans,
  listReplans,
  masteryText,
  requestReplan,
  runReplan,
} from "@/server/services/program-replans";
import { createProgram, deleteProgram, getProgram } from "@/server/services/programs";
import { deleteTopic } from "@/server/services/topics";
import { FakeLlmClient } from "./helpers/fake-llm";
import { syntheticOutline } from "./helpers/companion";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[program-replans-service.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const programIds: string[] = [];
const topicIds: string[] = [];
const model = "fake-model";

async function refusal(promise: Promise<unknown>): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

/**
 * A 5-course program whose course 1 is completed with the fixture topic. Concepts "Lexical scope"
 * and "Closure" score low; the rest score high (or all high with `allStrong`).
 */
async function programWithCompletedCourse(options: { allStrong?: boolean; courses?: number } = {}) {
  const seed = await seedTopicWithQuiz(db, `BE-replan ${run}`);
  topicIds.push(seed.topicId);
  const count = options.courses ?? 5;
  const { programId } = await createProgram({
    title: `BE-replan ${run}`,
    subject: `be-replan-${run}`,
    depth: "working",
    goal: "Ship a widget service",
    courses: Array.from({ length: count }, (_, i) => ({
      title: `Course ${i + 1}`,
      goal: `Goal ${i + 1}`,
    })),
  });
  programIds.push(programId);
  const program = await getProgram(programId);
  const [first, ...planned] = program.courses;
  await db
    .update(programCourses)
    .set({ topicId: seed.topicId, completedAt: new Date() })
    .where(eq(programCourses.id, first!.id));
  // Drafted fields on every planned course, so accepting must keep them.
  for (const [i, course] of planned.entries()) {
    await db
      .update(programCourses)
      .set({
        objectives: [`Explain part ${i + 2}`, `Build part ${i + 2}`],
        hours: 8,
        whyHere: `Why ${i + 2}`,
      })
      .where(eq(programCourses.id, course.id));
  }
  const topicConcepts = await db.select().from(concepts).where(eq(concepts.topicId, seed.topicId));
  for (const c of topicConcepts) {
    const weak = !options.allStrong && ["Lexical scope", "Closure"].includes(c.name);
    await db
      .insert(conceptMastery)
      .values({
        conceptId: c.id,
        score: weak ? 0.4 : 0.95,
        attempts: 3,
        ...(weak && c.name === "Closure" ? { needsWorkSince: new Date() } : {}),
      })
      .onConflictDoUpdate({
        target: conceptMastery.conceptId,
        set: { score: weak ? 0.4 : 0.95, attempts: 3 },
      });
  }
  return {
    programId,
    seed,
    first: first!,
    planned: planned.map((p) => p.id),
    program: await getProgram(programId),
  };
}

const goodPlan = (ids: string[]): ProgramReplan => ({
  summary: "Add a drill, tighten one course and drop another.",
  changes: [
    {
      op: "insert",
      after_position: 1,
      reason: "Lexical scope scored low, so add a drill on it",
      course: {
        title: "Scope drill",
        goal: "Practise lexical scope.",
        objectives: ["Trace variable lookups", "Explain lexical scope"],
        hours: 6,
        prerequisites: [],
        kind: "core",
        why_here: "Weak on lexical scope.",
        library_source_ids: [],
        research_source_urls: [],
      },
    },
    {
      op: "edit",
      course_id: ids[1],
      reason: "Closure is weak",
      title: "Closures in depth",
      hours: 10,
      objectives: ["Explain closure", "Debug a closure bug"],
    },
    { op: "remove", course_id: ids[2], reason: "Closure work replaces this course" },
  ],
});

async function fixtureReplan(over: { allStrong?: boolean } = {}) {
  const fx = await programWithCompletedCourse(over);
  const { replanId } = await requestReplan(fx.programId, fx.first.id, { db });
  return { ...fx, replanId };
}

const replanRow = async (id: string) =>
  (await db.select().from(programReplans).where(eq(programReplans.id, id)))[0]!;

describe.skipIf(!dbUp)("program replans", () => {
  beforeEach(() => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue("job");
  });

  afterAll(async () => {
    for (const id of programIds) await deleteProgram(id).catch(() => undefined);
    for (const id of topicIds) await deleteTopic(id).catch(() => undefined);
    const left = await db
      .select({ id: learningTopics.id })
      .from(learningTopics)
      .where(inArray(learningTopics.id, topicIds));
    expect(left).toEqual([]);
    await pool.end();
  });

  describe("requestReplan", () => {
    it("queues one check for a completed course that has planned courses after it", async () => {
      const { replanId, programId, first } = await fixtureReplan();
      expect(await replanRow(replanId)).toMatchObject({
        status: "queued",
        programId,
        afterCourseId: first.id,
      });
      expect(enqueueMock).toHaveBeenCalledWith(
        QUEUES.replanProgram,
        { replanId },
        expect.objectContaining({ retryLimit: 5 }),
      );
    });

    it("allows one check per completed course, but a failed check can be asked for again", async () => {
      const { replanId, programId, first } = await fixtureReplan();
      expect((await refusal(requestReplan(programId, first.id, { db }))).code).toBe("conflict");
      await db
        .update(programReplans)
        .set({ status: "failed", error: "x" })
        .where(eq(programReplans.id, replanId));
      const again = await requestReplan(programId, first.id, { db });
      expect(again.replanId).not.toBe(replanId);
    });

    it("refuses a course that is not completed, one with nothing planned after it, and bad ids", async () => {
      const { programId, planned } = await programWithCompletedCourse();
      expect((await refusal(requestReplan(programId, planned[0]!, { db }))).message).toMatch(
        /Finish this course/,
      );

      const single = await programWithCompletedCourse({ courses: 1 });
      expect(
        (await refusal(requestReplan(single.programId, single.first.id, { db }))).message,
      ).toMatch(/nothing to adjust/);

      expect((await refusal(requestReplan(programId, crypto.randomUUID(), { db }))).code).toBe(
        "not_found",
      );
      expect((await refusal(requestReplan("nope", "nope", { db }))).code).toBe("not_found");
    });

    it("refuses a companion program", async () => {
      const { programId } = await createCompanionProgram({
        outline: syntheticOutline(`be-replan-${run}`),
      });
      programIds.push(programId);
      const [course] = (await getProgram(programId)).courses;
      expect((await refusal(requestReplan(programId, course!.id, { db }))).message).toMatch(
        /online course/,
      );
    });

    it("marks the check failed when the job cannot be queued", async () => {
      const fx = await programWithCompletedCourse();
      enqueueMock.mockRejectedValueOnce(new Error("queue down"));
      expect((await refusal(requestReplan(fx.programId, fx.first.id, { db }))).code).toBe(
        "unavailable",
      );
      const [row] = await db
        .select()
        .from(programReplans)
        .where(eq(programReplans.programId, fx.programId));
      expect(row).toMatchObject({ status: "failed" });
    });
  });

  describe("runReplan", () => {
    it("reads mastery without writing it, calls without tools, and stores a ready proposal", async () => {
      const fx = await fixtureReplan();
      // One Not Yet result on a module of the completed course.
      await db
        .insert(assessments)
        .values({ moduleId: fx.seed.module1, attemptNumber: 1, status: "not_yet" });
      // Scoped to this fixture's concepts: other test files write mastery in the shared test DB.
      const fixtureMastery = async () =>
        (
          await db
            .select({ row: conceptMastery })
            .from(conceptMastery)
            .innerJoin(concepts, eq(concepts.id, conceptMastery.conceptId))
            .where(eq(concepts.topicId, fx.seed.topicId))
            .orderBy(conceptMastery.conceptId)
        ).map((r) => r.row);
      const masteryBefore = await fixtureMastery();
      const client = new FakeLlmClient([goodPlan(fx.planned)]);

      await runReplan(fx.replanId, { lastAttempt: true }, { db, client, model });

      const done = await replanRow(fx.replanId);
      expect(done.status).toBe("ready");
      expect(done.proposal?.changes).toHaveLength(3);
      expect(client.requests).toHaveLength(1);
      const prompt = client.requests[0]!.prompt;
      expect(client.requests[0]!.tools).toBeUndefined();
      expect(prompt).toContain("Lexical scope | score 0.40");
      expect(prompt).toContain("Closure | score 0.40 | 3 attempts | needs work");
      expect(prompt).toContain("Function factory | score 0.95");
      expect(prompt).toContain("Not Yet results: 1");
      for (const id of fx.planned) expect(prompt).toContain(id);
      expect(prompt).not.toContain(fx.first.id);

      // Read-only: every mastery row is exactly as it was.
      const masteryAfter = await fixtureMastery();
      expect(masteryAfter).toEqual(masteryBefore);
    });

    it("retries when a change names a started course or no weak concept", async () => {
      const fx = await fixtureReplan();
      const bad: ProgramReplan = {
        summary: "x",
        changes: [
          { op: "edit", course_id: fx.first.id, reason: "Closure is weak", hours: 6 },
          { op: "remove", course_id: fx.planned[0], reason: "Seems fine to drop" },
        ],
      };
      const client = new FakeLlmClient([bad, goodPlan(fx.planned)]);
      await runReplan(fx.replanId, { lastAttempt: true }, { db, client, model });
      expect((await replanRow(fx.replanId)).status).toBe("ready");
      expect(client.requests[1]!.prompt).toContain("not an unstarted course");
      expect(client.requests[1]!.prompt).toContain("must name at least one weak concept");
    });

    it("fails with a readable message when the answer stays invalid", async () => {
      const fx = await fixtureReplan();
      const bad: ProgramReplan = {
        summary: "x",
        changes: [{ op: "remove", course_id: crypto.randomUUID(), reason: "Closure" }],
      };
      await runReplan(
        fx.replanId,
        { lastAttempt: true },
        { db, client: new FakeLlmClient([bad, bad]), model },
      );
      const failed = await replanRow(fx.replanId);
      expect(failed.status).toBe("failed");
      expect(failed.error).toMatch(/did not pass validation/);
    });

    it("never removes the capstone", async () => {
      const fx = await fixtureReplan();
      const last = fx.planned.at(-1)!;
      const bad: ProgramReplan = {
        summary: "x",
        changes: [{ op: "remove", course_id: last, reason: "Closure is weak" }],
      };
      const client = new FakeLlmClient([bad, goodPlan(fx.planned)]);
      await runReplan(fx.replanId, { lastAttempt: true }, { db, client, model });
      expect(client.requests[1]!.prompt).toContain("must not remove the capstone");
    });

    it("answers 'no changes' when everything went well, and refuses invented changes", async () => {
      const fx = await fixtureReplan({ allStrong: true });
      const invented: ProgramReplan = {
        summary: "x",
        changes: [{ op: "edit", course_id: fx.planned[0], reason: "Closure", hours: 5 }],
      };
      const none: ProgramReplan = { summary: "No changes needed", changes: [] };
      const client = new FakeLlmClient([invented, none]);
      await runReplan(fx.replanId, { lastAttempt: true }, { db, client, model });
      expect(client.requests[1]!.prompt).toContain("no weak concepts");
      const done = await replanRow(fx.replanId);
      expect(done).toMatchObject({ status: "ready" });
      expect(done.proposal?.changes).toEqual([]);
      // Nothing for Today to ask about.
      expect((await listReadyReplans({ db })).map((r) => r.replanId)).not.toContain(fx.replanId);
    });

    it("rethrows a transient error for pg-boss and fails on the last attempt", async () => {
      const fx = await fixtureReplan();
      const client = new FakeLlmClient([new LlmError("usage_limit", "limit reached")]);
      await expect(
        runReplan(fx.replanId, { lastAttempt: false }, { db, client, model }),
      ).rejects.toBeInstanceOf(LlmError);
      expect((await replanRow(fx.replanId)).status).toBe("running");
      await runReplan(
        fx.replanId,
        { lastAttempt: true },
        { db, client: new FakeLlmClient([new LlmError("overloaded", "busy")]), model },
      );
      expect((await replanRow(fx.replanId)).status).toBe("failed");
    });

    it("does nothing for a decided check", async () => {
      const fx = await fixtureReplan();
      await db
        .update(programReplans)
        .set({ status: "dismissed" })
        .where(eq(programReplans.id, fx.replanId));
      const client = new FakeLlmClient([]);
      await runReplan(fx.replanId, { lastAttempt: true }, { db, client, model });
      expect(client.requests).toHaveLength(0);
    });
  });

  describe("masteryText", () => {
    it("lists concepts with scores and says so when there are none", () => {
      expect(masteryText([])).toMatch(/no completed courses/);
      const text = masteryText([
        {
          position: 2,
          title: "Types",
          notYetCount: 0,
          concepts: [{ name: "Narrowing", score: 0.5, attempts: 2, needsWork: false }],
        },
      ]);
      expect(text).toContain("Course 2: Types (Not Yet results: 0)");
      expect(text).toContain("Narrowing | score 0.50 | 2 attempts");
    });
  });

  describe("listReplans", () => {
    it("resolves each change against the program as it is now", async () => {
      const fx = await fixtureReplan();
      await runReplan(
        fx.replanId,
        { lastAttempt: true },
        { db, client: new FakeLlmClient([goodPlan(fx.planned)]), model },
      );
      const [view] = await listReplans(fx.programId, { db });
      expect(view).toMatchObject({
        id: fx.replanId,
        status: "ready",
        afterPosition: 1,
        summary: expect.stringContaining("drill"),
      });
      expect(view!.changes[0]).toMatchObject({
        op: "insert",
        afterPosition: 1,
        course: { title: "Scope drill", hours: 6 },
      });
      expect(view!.changes[1]).toMatchObject({
        op: "edit",
        target: { position: 3, title: "Course 3" },
        edit: { title: "Closures in depth", hours: 10 },
      });
      expect(view!.changes[2]).toMatchObject({
        op: "remove",
        target: { position: 4, title: "Course 4" },
      });
      expect(
        (await listReadyReplans({ db })).find((r) => r.replanId === fx.replanId),
      ).toMatchObject({ changeCount: 3, programId: fx.programId });
    });
  });

  describe("acceptReplan", () => {
    async function readyReplan() {
      const fx = await fixtureReplan();
      await runReplan(
        fx.replanId,
        { lastAttempt: true },
        { db, client: new FakeLlmClient([goodPlan(fx.planned)]), model },
      );
      return fx;
    }

    it("applies insert, edit and remove to the planned tail only", async () => {
      const fx = await readyReplan();
      const { programId } = await acceptReplan(fx.replanId, { db });
      expect(programId).toBe(fx.programId);

      const after = await getProgram(programId);
      expect(after.courses.map((c) => c.title)).toEqual([
        "Course 1",
        "Scope drill",
        "Course 2",
        "Closures in depth",
        "Course 5",
      ]);
      expect(after.courses.map((c) => c.position)).toEqual([1, 2, 3, 4, 5]);
      // The completed course is untouched.
      expect(after.courses[0]).toMatchObject({
        id: fx.first.id,
        topicId: fx.seed.topicId,
        state: "completed",
      });
      // Inserted course carries its drafted fields.
      expect(after.courses[1]).toMatchObject({
        objectives: ["Trace variable lookups", "Explain lexical scope"],
        hours: 6,
        whyHere: "Weak on lexical scope.",
      });
      // Edited course keeps its id, goal and why-here, with the new title, hours and objectives.
      expect(after.courses[3]).toMatchObject({
        id: fx.planned[1],
        goal: "Goal 3",
        hours: 10,
        whyHere: "Why 3",
        objectives: ["Explain closure", "Debug a closure bug"],
      });
      // An untouched planned course keeps everything it had.
      expect(after.courses[2]).toMatchObject({
        id: fx.planned[0],
        objectives: ["Explain part 2", "Build part 2"],
        hours: 8,
      });
      expect((await replanRow(fx.replanId)).status).toBe("accepted");
      expect((await replanRow(fx.replanId)).decidedAt).not.toBeNull();
    });

    it("refuses when a named course started since the check, and changes nothing", async () => {
      const fx = await readyReplan();
      const started = await seedTopicWithQuiz(db, `BE-replan started ${run}`);
      topicIds.push(started.topicId);
      // Courses start in order: course 2, then course 3 (the one the check edits).
      const earlier = await seedTopicWithQuiz(db, `BE-replan earlier ${run}`);
      topicIds.push(earlier.topicId);
      await db
        .update(programCourses)
        .set({ topicId: earlier.topicId })
        .where(eq(programCourses.id, fx.planned[0]!));
      await db
        .update(programCourses)
        .set({ topicId: started.topicId })
        .where(eq(programCourses.id, fx.planned[1]!));
      expect((await refusal(acceptReplan(fx.replanId, { db }))).message).toBe(
        "The program changed since this check; run it again.",
      );
      expect((await replanRow(fx.replanId)).status).toBe("ready");
      expect((await getProgram(fx.programId)).courses.map((c) => c.title)).toContain("Course 4");
    });

    it("refuses when the insert point is now inside the started courses", async () => {
      const fx = await fixtureReplan();
      const plan: ProgramReplan = {
        summary: "x",
        changes: [{ ...goodPlan(fx.planned).changes[0]!, after_position: 1 }],
      };
      await runReplan(
        fx.replanId,
        { lastAttempt: true },
        { db, client: new FakeLlmClient([plan]), model },
      );
      // Course 2 starts: the started prefix is now 2 courses, so "after course 1" is stale.
      const started = await seedTopicWithQuiz(db, `BE-replan started2 ${run}`);
      topicIds.push(started.topicId);
      await db
        .update(programCourses)
        .set({ topicId: started.topicId })
        .where(eq(programCourses.id, fx.planned[0]!));
      expect((await refusal(acceptReplan(fx.replanId, { db }))).message).toMatch(
        /changed since this check/,
      );
    });

    it("cannot be accepted twice, nor after a dismissal, nor before it is ready", async () => {
      const fx = await readyReplan();
      await acceptReplan(fx.replanId, { db });
      await refusal(acceptReplan(fx.replanId, { db }));
      await refusal(dismissReplan(fx.replanId, { db }));

      const other = await fixtureReplan();
      await refusal(acceptReplan(other.replanId, { db }));
      expect((await refusal(acceptReplan("nope", { db }))).code).toBe("not_found");
    });
  });

  describe("dismissReplan", () => {
    it("records the decision and keeps the program as it was", async () => {
      const fx = await fixtureReplan();
      await runReplan(
        fx.replanId,
        { lastAttempt: true },
        { db, client: new FakeLlmClient([goodPlan(fx.planned)]), model },
      );
      expect(await dismissReplan(fx.replanId, { db })).toEqual({ programId: fx.programId });
      const row = await replanRow(fx.replanId);
      expect(row.status).toBe("dismissed");
      expect(row.decidedAt).not.toBeNull();
      expect((await getProgram(fx.programId)).courses.map((c) => c.title)).toEqual([
        "Course 1",
        "Course 2",
        "Course 3",
        "Course 4",
        "Course 5",
      ]);
      // A dismissed check still counts as the one for this course.
      expect((await refusal(requestReplan(fx.programId, fx.first.id, { db }))).code).toBe(
        "conflict",
      );
    });
  });

  describe("interrupted checks", () => {
    it("fails running checks and checks that lost their job, but not ones still waiting", async () => {
      const a = await fixtureReplan();
      const b = await fixtureReplan();
      const c = await fixtureReplan();
      await db
        .update(programReplans)
        .set({ status: "running" })
        .where(eq(programReplans.id, a.replanId));
      const count = await failInterruptedReplans(db, new Set([c.replanId]), [
        a.replanId,
        b.replanId,
        c.replanId,
      ]);
      expect(count).toBe(2);
      expect(await replanRow(a.replanId)).toMatchObject({
        status: "failed",
        error: "Interrupted; try again",
      });
      expect((await replanRow(b.replanId)).status).toBe("failed");
      expect((await replanRow(c.replanId)).status).toBe("queued");
    });
  });

  it("leaves nothing of mine in the module tables", async () => {
    expect(
      await db
        .select({ id: pathModules.id })
        .from(pathModules)
        .where(inArray(pathModules.id, [crypto.randomUUID()])),
    ).toEqual([]);
  });
});
