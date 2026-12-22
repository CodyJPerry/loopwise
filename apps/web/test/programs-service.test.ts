// Programs and courses against real Postgres. The job queue is stubbed (no worker, no fetching)
// and nothing calls a model. Fixtures carry a per-run tag in their titles and URLs, so tests never
// touch real data in the shared development database; everything created is deleted afterwards.
// Skipped when Postgres is down.
import { and, asc, eq, inArray, like, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));

import { db, pool } from "@/server/db/client";
import {
  learningPaths,
  learningTopics,
  librarySources,
  pathModules,
  programCourses,
  programs,
  sources,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import type { ProgramDepth } from "@/lib/course-state";
import { addLibrarySource } from "@/server/services/library";
import {
  CourseStartedPartiallyError,
  createProgram,
  deleteProgram,
  getCourseContextForTopic,
  getProgram,
  listPrograms,
  listStartableCourses,
  startCourse,
  syncCourseCompletion,
  updatePlannedCourses,
  updateProgram,
} from "@/server/services/programs";
import { deleteTopic } from "@/server/services/topics";
import { seedMetProject } from "./helpers/projects";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[programs-service.test] Postgres is not reachable; skipping integration tests.");
}

const run = crypto.randomUUID().slice(0, 8);
const host = `prog-${run}.example.com`;
const url = (path: string) => `https://${host}/${path}`;
const programIds: string[] = [];

async function rejection(promise: Promise<unknown>): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

async function newProgram(
  titles: string[],
  over: { depth?: ProgramDepth; subject?: string; goal?: string } = {},
) {
  const { programId } = await createProgram({
    title: `Program ${run}`,
    subject: over.subject ?? `subj${run}`,
    depth: over.depth ?? "working",
    goal: over.goal,
    courses: titles.map((title) => ({ title: `${title} ${run}` })),
  });
  programIds.push(programId);
  return { programId, program: await getProgram(programId) };
}

let approvedCount = 0;
async function approvedSource() {
  approvedCount += 1;
  return addLibrarySource({
    url: url(`src-${approvedCount}`),
    title: `Source ${approvedCount} ${run}`,
    subjects: [`subj${run}`],
  });
}

/** Marks every module of the topic's latest path mastered, like passing the last assessment. */
async function masterEveryModule(topicId: string, at = new Date()) {
  const [path] = await db.select().from(learningPaths).where(eq(learningPaths.topicId, topicId));
  await db.update(pathModules).set({ masteredAt: at }).where(eq(pathModules.pathId, path!.id));
}

const courseRow = async (id: string) =>
  (await db.select().from(programCourses).where(eq(programCourses.id, id)))[0]!;

describe.skipIf(!dbUp)("programs and courses", () => {
  beforeEach(() => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await db.delete(programs).where(inArray(programs.id, programIds));
    await db.delete(learningTopics).where(like(learningTopics.title, `%${run}%`));
    await db.delete(librarySources).where(like(librarySources.url, `%${host}%`));
    await pool.end();
  });

  // ── Creating ──────────────────────────────────────────────────────────────

  describe("createProgram", () => {
    it("creates a program with numbered courses and a normalized subject", async () => {
      const { programId } = await createProgram({
        title: `  JS ${run}  `,
        subject: " Web  APIs ",
        depth: "deep",
        goal: " Be good ",
        courses: [
          { title: "Foundations", goal: " the basics " },
          { title: "Functions" },
          { title: "Async" },
        ],
      });
      programIds.push(programId);
      const detail = await getProgram(programId);
      expect(detail).toMatchObject({
        title: `JS ${run}`,
        subject: "web-apis",
        depth: "deep",
        goal: "Be good",
        courseCount: 3,
        completedCount: 0,
      });
      expect(detail.courses.map((c) => [c.position, c.title])).toEqual([
        [1, "Foundations"],
        [2, "Functions"],
        [3, "Async"],
      ]);
      expect(detail.courses[0]!.goal).toBe("the basics");
      expect(detail.courses[1]!.goal).toBeNull();
      expect(detail.createdAt).toBeInstanceOf(Date);
    });

    it("refuses bad input with a plain message", async () => {
      const base = {
        title: `T ${run}`,
        subject: "x",
        depth: "working" as const,
        courses: [{ title: "One" }],
      };
      const bad = (over: object) => rejection(createProgram({ ...base, ...over }));
      expect((await bad({ title: "  " })).message).toBe("Give the program a title.");
      expect((await bad({ subject: "   " })).message).toBe("Add a subject.");
      expect((await bad({ depth: "huge" })).message).toMatch(/Pick a depth/);
      expect((await bad({ courses: [] })).message).toBe("Add at least one course.");
      expect((await bad({ courses: [{ title: "" }] })).message).toBe("Give every course a title.");
      expect(
        (await bad({ courses: Array.from({ length: 31 }, (_, i) => ({ title: `C${i}` })) }))
          .message,
      ).toBe("Use at most 30 courses.");
      expect((await bad({ title: "x".repeat(201) })).message).toMatch(/under 200/);
      expect((await bad({ goal: "x".repeat(1001) })).message).toMatch(/under 1000/);
      expect((await bad({ subject: "x".repeat(41) })).message).toMatch(/under 40/);
      // Nothing was created by any of those.
      const stray = await db
        .select()
        .from(programs)
        .where(like(programs.title, `T ${run}%`));
      expect(stray).toHaveLength(0);
    });

    it("accepts exactly 30 courses", async () => {
      const { programId } = await createProgram({
        title: `Thirty ${run}`,
        subject: "x",
        depth: "overview",
        courses: Array.from({ length: 30 }, (_, i) => ({ title: `C${i + 1}` })),
      });
      programIds.push(programId);
      expect((await getProgram(programId)).courseCount).toBe(30);
    });

    it("lists the program in listPrograms with its current course", async () => {
      const { programId } = await newProgram(["Alpha", "Beta"]);
      const summary = (await listPrograms()).find((p) => p.id === programId);
      expect(summary).toMatchObject({ courseCount: 2, completedCount: 0, depth: "working" });
      expect(summary!.current).toMatchObject({ position: 1, state: "ready", topicId: null });
      expect(summary).not.toHaveProperty("courses");
    });

    it("reports not_found for a bad or unknown program id", async () => {
      expect((await rejection(getProgram("nope"))).code).toBe("not_found");
      expect((await rejection(getProgram(crypto.randomUUID()))).code).toBe("not_found");
    });
  });

  // ── Gate state ────────────────────────────────────────────────────────────

  describe("course gates", () => {
    it("opens course 1 and locks the rest with the reason naming the previous course", async () => {
      const { program } = await newProgram(["Foundations", "Functions", "Async"]);
      const [one, two, three] = program.courses;
      expect(one).toMatchObject({ state: "ready", reasons: [], progress: null });
      expect(two).toMatchObject({
        state: "locked",
        reasons: [`Finish Course 1: Foundations ${run} first.`],
      });
      expect(three!.reasons).toEqual([`Finish Course 2: Functions ${run} first.`]);
    });

    it("lists only the ready course of each program as startable", async () => {
      const { programId } = await newProgram(["Alpha", "Beta", "Gamma"]);
      const mine = (await listStartableCourses()).filter((c) => c.programId === programId);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({
        position: 1,
        courseCount: 3,
        title: `Alpha ${run}`,
        programTitle: `Program ${run}`,
      });
    });
  });

  // ── Starting a course ─────────────────────────────────────────────────────

  describe("startCourse", () => {
    it("creates the topic with the mapped depth and links it, queueing linked sources", async () => {
      const depths: [ProgramDepth, string][] = [
        ["overview", "skim"],
        ["working", "learn"],
        ["deep", "master"],
      ];
      for (const [depth, topicDepth] of depths) {
        const { program } = await newProgram(["Starter"], { depth, goal: "Program goal" });
        const entry = await approvedSource();
        const { topicId } = await startCourse(program.courses[0]!.id, {
          librarySourceIds: [entry.id],
        });

        const [topic] = await db
          .select()
          .from(learningTopics)
          .where(eq(learningTopics.id, topicId));
        expect(topic).toMatchObject({ title: `Starter ${run}`, depth: topicDepth });
        expect((await courseRow(program.courses[0]!.id)).topicId).toBe(topicId);
        const rows = await db.select().from(sources).where(eq(sources.topicId, topicId));
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          librarySourceId: entry.id,
          origin: "url",
          status: "pending",
        });
        expect(enqueueMock).toHaveBeenLastCalledWith(expect.any(String), { sourceId: rows[0]!.id });
      }
    });

    it("uses the course goal for the topic", async () => {
      const { programId } = await createProgram({
        title: `Goal ${run}`,
        subject: "x",
        depth: "working",
        courses: [{ title: `Goal course ${run}`, goal: "Course goal" }],
      });
      programIds.push(programId);
      const entry = await approvedSource();
      const course = (await getProgram(programId)).courses[0]!;
      const { topicId } = await startCourse(course.id, { librarySourceIds: [entry.id] });
      const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
      expect(topic!.goal).toBe("Course goal");
    });

    it("moves the course to in progress and keeps the next one locked", async () => {
      const { programId, program } = await newProgram(["First", "Second"]);
      const entry = await approvedSource();
      await startCourse(program.courses[0]!.id, { librarySourceIds: [entry.id] });
      const after = await getProgram(programId);
      expect(after.courses[0]).toMatchObject({ state: "in-progress" });
      expect(after.courses[0]!.progress).toMatchObject({ moduleCount: 0, masteredCount: 0 });
      expect(after.courses[1]!.state).toBe("locked");
      expect(after.current).toMatchObject({ position: 1, state: "in-progress" });
      expect((await listStartableCourses()).some((c) => c.programId === programId)).toBe(false);
    });

    it("refuses a locked course with its reason, and creates nothing", async () => {
      const { program } = await newProgram(["First", "Second"]);
      const entry = await approvedSource();
      const before = await db
        .select()
        .from(learningTopics)
        .where(like(learningTopics.title, `Second ${run}`));
      const error = await rejection(
        startCourse(program.courses[1]!.id, { librarySourceIds: [entry.id] }),
      );
      expect(error.message).toBe(`Finish Course 1: First ${run} first.`);
      const after = await db
        .select()
        .from(learningTopics)
        .where(like(learningTopics.title, `Second ${run}`));
      expect(after).toHaveLength(before.length);
    });

    it("refuses an already started course", async () => {
      const { program } = await newProgram(["Only"]);
      const entry = await approvedSource();
      await startCourse(program.courses[0]!.id, { librarySourceIds: [entry.id] });
      expect(
        (await rejection(startCourse(program.courses[0]!.id, { librarySourceIds: [entry.id] })))
          .message,
      ).toBe("This course has already started.");
    });

    it("refuses an empty pick, an unapproved entry and an unknown entry, creating nothing", async () => {
      const { program } = await newProgram(["Picky"]);
      const courseId = program.courses[0]!.id;
      expect((await rejection(startCourse(courseId, { librarySourceIds: [] }))).message).toBe(
        "Pick at least one source.",
      );
      const [pending] = await db
        .insert(librarySources)
        .values({
          url: url("pending"),
          title: "Still pending",
          kind: "article",
          domain: host,
          subjects: ["x"],
          status: "proposed",
          origin: "starter_pack",
        })
        .returning();
      const unapproved = await rejection(
        startCourse(courseId, { librarySourceIds: [pending!.id] }),
      );
      expect(unapproved.message).toContain('"Still pending"');
      expect(
        (await rejection(startCourse(courseId, { librarySourceIds: [crypto.randomUUID()] }))).code,
      ).toBe("not_found");
      expect((await rejection(startCourse("nope", { librarySourceIds: [pending!.id] }))).code).toBe(
        "not_found",
      );
      expect((await courseRow(courseId)).topicId).toBeNull();
      expect(
        await db
          .select()
          .from(learningTopics)
          .where(like(learningTopics.title, `Picky ${run}`)),
      ).toHaveLength(0);
    });

    it("leaves exactly one topic when two starts race", async () => {
      const { program } = await newProgram(["Racer"]);
      const entry = await approvedSource();
      const courseId = program.courses[0]!.id;
      const results = await Promise.allSettled([
        startCourse(courseId, { librarySourceIds: [entry.id] }),
        startCourse(courseId, { librarySourceIds: [entry.id] }),
      ]);
      const ok = results.filter((r) => r.status === "fulfilled");
      const failed = results.filter((r) => r.status === "rejected");
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect(((failed[0] as PromiseRejectedResult).reason as ServiceError).message).toBe(
        "This course has already started.",
      );
      const topics = await db
        .select()
        .from(learningTopics)
        .where(eq(learningTopics.title, `Racer ${run}`));
      expect(topics).toHaveLength(1);
      expect((await courseRow(courseId)).topicId).toBe(topics[0]!.id);
    });

    it("keeps the course started and says so when a source cannot be queued", async () => {
      const { program } = await newProgram(["Partial"]);
      const entry = await approvedSource();
      enqueueMock.mockRejectedValueOnce(new Error("down"));
      let caught: unknown;
      try {
        await startCourse(program.courses[0]!.id, { librarySourceIds: [entry.id] });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(CourseStartedPartiallyError);
      const partial = caught as CourseStartedPartiallyError;
      expect(partial.message).toMatch(/The course started, but a source could not be added/);
      expect((await courseRow(program.courses[0]!.id)).topicId).toBe(partial.topicId);
    });
  });

  describe("startCourse and edits", () => {
    it("waits for the program lock, and refuses cleanly when an edit removed the course", async () => {
      const { programId, program } = await newProgram(["Stays", "Goes"]);
      const entry = await approvedSource();
      const goes = program.courses[1]!.id;
      // Make course 2 startable so the gate does not stop us before the link step.
      await db
        .update(programCourses)
        .set({ completedAt: new Date() })
        .where(eq(programCourses.id, program.courses[0]!.id));

      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const lockTaken = new Promise<void>((resolve) => (locked = resolve));
      const editor = db.transaction(async (tx) => {
        await tx.execute(sql`select id from programs where id = ${programId} for update`);
        // An edit in flight: the course is removed inside the held transaction.
        await tx.delete(programCourses).where(eq(programCourses.id, goes));
        locked();
        await held;
      });
      await lockTaken;

      let settled = false;
      const starting = startCourse(goes, { librarySourceIds: [entry.id] }).then(
        () => (settled = true),
        (error: unknown) => {
          settled = true;
          return error;
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false); // blocked on the program row lock

      release();
      await editor;
      const error = (await starting) as ServiceError;
      expect(error).toBeInstanceOf(ServiceError);
      expect(error.code).toBe("not_found");
      // The topic made for the losing start is gone.
      expect(
        await db
          .select()
          .from(learningTopics)
          .where(eq(learningTopics.title, `Goes ${run}`)),
      ).toHaveLength(0);
    });
  });

  // ── Editing planned courses ───────────────────────────────────────────────

  describe("updatePlannedCourses", () => {
    it("renames, reorders, adds and removes planned courses, keeping the started prefix", async () => {
      const { programId, program } = await newProgram(["One", "Two", "Three", "Four"]);
      const [one, two, three, four] = program.courses;
      const entry = await approvedSource();
      await startCourse(one!.id, { librarySourceIds: [entry.id] });
      // Course 1 is started and not completed, so course 2 is still planned and may move.

      await updatePlannedCourses(programId, [
        { id: four!.id, title: `Four renamed ${run}`, goal: "new goal" },
        { title: `Brand new ${run}` },
        { id: two!.id, title: two!.title },
      ]);
      const after = await getProgram(programId);
      expect(after.courses.map((c) => [c.position, c.title])).toEqual([
        [1, `One ${run}`],
        [2, `Four renamed ${run}`],
        [3, `Brand new ${run}`],
        [4, `Two ${run}`],
      ]);
      expect(after.courses[0]!.id).toBe(one!.id);
      expect(after.courses[1]).toMatchObject({ id: four!.id, goal: "new goal" });
      expect(after.courses[3]!.id).toBe(two!.id);
      // Course 3 was left out, so it is gone.
      expect(
        await db.select().from(programCourses).where(eq(programCourses.id, three!.id)),
      ).toHaveLength(0);
      // The started course keeps its topic and is untouched.
      expect(after.courses[0]!.topicId).not.toBeNull();
    });

    it("treats a completed course as part of the started prefix", async () => {
      const { programId, program } = await newProgram(["Done", "Next"]);
      await db
        .update(programCourses)
        .set({ completedAt: new Date() })
        .where(eq(programCourses.id, program.courses[0]!.id));
      await updatePlannedCourses(programId, [{ id: program.courses[1]!.id, title: "Renamed" }]);
      const after = await getProgram(programId);
      expect(after.courses.map((c) => c.title)).toEqual([`Done ${run}`, "Renamed"]);
      expect(after.courses[1]!.state).toBe("ready");
    });

    it("refuses an id from the started prefix, even for a rename", async () => {
      const { programId, program } = await newProgram(["Started", "Planned"]);
      const entry = await approvedSource();
      await startCourse(program.courses[0]!.id, { librarySourceIds: [entry.id] });
      const error = await rejection(
        updatePlannedCourses(programId, [
          { id: program.courses[0]!.id, title: "Hijacked" },
          { id: program.courses[1]!.id, title: "Planned" },
        ]),
      );
      expect(error.message).toBe("That course has already started and cannot be edited.");
      const after = await getProgram(programId);
      expect(after.courses.map((c) => c.title)).toEqual([`Started ${run}`, `Planned ${run}`]);
    });

    it("refuses removing a started course by leaving it out of the list", async () => {
      const { programId, program } = await newProgram(["Started", "Planned"]);
      const entry = await approvedSource();
      await startCourse(program.courses[0]!.id, { librarySourceIds: [entry.id] });
      await updatePlannedCourses(programId, []);
      const after = await getProgram(programId);
      expect(after.courses.map((c) => c.title)).toEqual([`Started ${run}`]);
    });

    it("refuses ids from another program, unknown ids and duplicates, changing nothing", async () => {
      const a = await newProgram(["A1", "A2"]);
      const b = await newProgram(["B1", "B2"]);
      const foreign = await rejection(
        updatePlannedCourses(a.programId, [{ id: b.program.courses[0]!.id, title: "Stolen" }]),
      );
      expect(foreign.code).toBe("not_found");
      expect(
        (
          await rejection(
            updatePlannedCourses(a.programId, [{ id: crypto.randomUUID(), title: "x" }]),
          )
        ).code,
      ).toBe("not_found");
      const dup = await rejection(
        updatePlannedCourses(a.programId, [
          { id: a.program.courses[0]!.id, title: "x" },
          { id: a.program.courses[0]!.id, title: "y" },
        ]),
      );
      expect(dup.code).toBe("not_found");
      expect((await getProgram(a.programId)).courses.map((c) => c.title)).toEqual([
        `A1 ${run}`,
        `A2 ${run}`,
      ]);
      expect((await getProgram(b.programId)).courses.map((c) => c.title)).toEqual([
        `B1 ${run}`,
        `B2 ${run}`,
      ]);
    });

    it("validates titles and the course count, and keeps at least one course", async () => {
      const { programId } = await newProgram(["Only"]);
      expect((await rejection(updatePlannedCourses(programId, [{ title: " " }]))).message).toBe(
        "Give every course a title.",
      );
      expect((await rejection(updatePlannedCourses(programId, []))).message).toBe(
        "Keep at least one course.",
      );
      const tooMany = Array.from({ length: 31 }, (_, i) => ({ title: `C${i}` }));
      expect((await rejection(updatePlannedCourses(programId, tooMany))).message).toMatch(
        /at most 30/,
      );
      expect(
        (await rejection(updatePlannedCourses(crypto.randomUUID(), [{ title: "x" }]))).code,
      ).toBe("not_found");
      expect((await getProgram(programId)).courseCount).toBe(1);
    });

    it("survives a full reversal of the planned list (unique positions never trip)", async () => {
      const { programId, program } = await newProgram(["A", "B", "C", "D", "E"]);
      await updatePlannedCourses(
        programId,
        [...program.courses].reverse().map((c) => ({ id: c.id, title: c.title })),
      );
      const after = await getProgram(programId);
      expect(after.courses.map((c) => c.title)).toEqual(
        [...program.courses].reverse().map((c) => c.title),
      );
      expect(after.courses.map((c) => c.position)).toEqual([1, 2, 3, 4, 5]);
    });
  });

  // ── Program settings and deletion ─────────────────────────────────────────

  describe("updateProgram and deleteProgram", () => {
    it("updates the program's settings and normalizes the subject", async () => {
      const { programId } = await newProgram(["One"]);
      await updateProgram(programId, {
        title: `Renamed ${run}`,
        subject: "Machine Learning",
        depth: "deep",
        goal: "",
      });
      expect(await getProgram(programId)).toMatchObject({
        title: `Renamed ${run}`,
        subject: "machine-learning",
        depth: "deep",
        goal: null,
      });
      expect(
        (await rejection(updateProgram(programId, { title: "", subject: "x", depth: "deep" })))
          .message,
      ).toBe("Give the program a title.");
      expect(
        (
          await rejection(
            updateProgram(crypto.randomUUID(), { title: "t", subject: "x", depth: "deep" }),
          )
        ).code,
      ).toBe("not_found");
    });

    it("deletes the program and its courses but keeps their topics", async () => {
      const { programId, program } = await newProgram(["Keeper"]);
      const entry = await approvedSource();
      const { topicId } = await startCourse(program.courses[0]!.id, {
        librarySourceIds: [entry.id],
      });

      await deleteProgram(programId);
      expect(await db.select().from(programs).where(eq(programs.id, programId))).toHaveLength(0);
      expect(
        await db.select().from(programCourses).where(eq(programCourses.programId, programId)),
      ).toHaveLength(0);
      const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
      expect(topic).toBeDefined();
      const kept = await db.select().from(sources).where(eq(sources.topicId, topicId));
      expect(kept).toHaveLength(1);
      expect((await rejection(deleteProgram(programId))).code).toBe("not_found");
      expect((await rejection(deleteProgram("nope"))).code).toBe("not_found");
    });
  });

  // ── Topic deletion, completion and context ────────────────────────────────

  describe("topics, completion and context", () => {
    it("deleting an uncompleted course's topic sends the course back to ready", async () => {
      const { programId, program } = await newProgram(["Reset", "After"]);
      const entry = await approvedSource();
      const { topicId } = await startCourse(program.courses[0]!.id, {
        librarySourceIds: [entry.id],
      });
      await deleteTopic(topicId);

      const row = await courseRow(program.courses[0]!.id);
      expect(row.topicId).toBeNull();
      const after = await getProgram(programId);
      expect(after.courses[0]).toMatchObject({ state: "ready", progress: null });
      expect(after.courses[1]!.state).toBe("locked");
    });

    it("deleting a completed course's topic keeps the course completed", async () => {
      const { programId, program } = await newProgram(["Finished", "Following"]);
      const entry = await approvedSource();
      const { topicId } = await startCourse(program.courses[0]!.id, {
        librarySourceIds: [entry.id],
      });
      await db
        .update(programCourses)
        .set({ completedAt: new Date() })
        .where(eq(programCourses.id, program.courses[0]!.id));
      await deleteTopic(topicId);

      const after = await getProgram(programId);
      expect(after.courses[0]).toMatchObject({ state: "completed", topicId: null });
      expect(after.courses[1]!.state).toBe("ready");
      expect(after.completedCount).toBe(1);
    });

    it("records completion once, in the call that sees every module mastered", async () => {
      const { programId, program } = await newProgram(["Gated", "Opened"]);
      const topic = await seedTopicWithQuiz(db, `Seeded course ${run}`);
      await db
        .update(programCourses)
        .set({ topicId: topic.topicId })
        .where(eq(programCourses.id, program.courses[0]!.id));
      const now = new Date("2026-12-10T12:00:00Z");

      // Nothing mastered yet: not complete, and course 2 stays locked.
      expect(await syncCourseCompletion(db, topic.topicId, now)).toBe(false);
      expect((await getProgram(programId)).courses[1]!.state).toBe("locked");

      // Some modules mastered: still not complete.
      const [path] = await db
        .select()
        .from(learningPaths)
        .where(eq(learningPaths.topicId, topic.topicId));
      const modules = await db
        .select()
        .from(pathModules)
        .where(eq(pathModules.pathId, path!.id))
        .orderBy(asc(pathModules.position));
      expect(modules.length).toBeGreaterThan(1);
      await db
        .update(pathModules)
        .set({ masteredAt: now })
        .where(eq(pathModules.id, modules[0]!.id));
      expect(await syncCourseCompletion(db, topic.topicId, now)).toBe(false);

      // Every module mastered: written once (the course's project is Met, which every ordinary
      // course needs besides mastery).
      await seedMetProject(db, program.courses[0]!.id);
      await masterEveryModule(topic.topicId, now);
      expect(await syncCourseCompletion(db, topic.topicId, now)).toBe(true);
      expect((await courseRow(program.courses[0]!.id)).completedAt?.toISOString()).toBe(
        now.toISOString(),
      );
      // Idempotent: a second call neither writes nor changes the time.
      expect(await syncCourseCompletion(db, topic.topicId, new Date("2026-12-20T00:00:00Z"))).toBe(
        false,
      );
      expect((await courseRow(program.courses[0]!.id)).completedAt?.toISOString()).toBe(
        now.toISOString(),
      );

      const after = await getProgram(programId);
      expect(after.courses[0]!.state).toBe("completed");
      expect(after.courses[1]).toMatchObject({ state: "ready", reasons: [] });
      expect(after.completedCount).toBe(1);
      expect(after.current).toMatchObject({ position: 2, state: "ready" });
    });

    it("returns false for a topic that is not a course", async () => {
      const topic = await seedTopicWithQuiz(db, `Plain topic ${run}`);
      await masterEveryModule(topic.topicId);
      expect(await syncCourseCompletion(db, topic.topicId, new Date())).toBe(false);
    });

    it("heals a missing completion when the program is read", async () => {
      const { programId, program } = await newProgram(["Healed", "Unlocked"]);
      const topic = await seedTopicWithQuiz(db, `Healed topic ${run}`);
      await db
        .update(programCourses)
        .set({ topicId: topic.topicId })
        .where(eq(programCourses.id, program.courses[0]!.id));
      await seedMetProject(db, program.courses[0]!.id);
      await masterEveryModule(topic.topicId);
      expect((await courseRow(program.courses[0]!.id)).completedAt).toBeNull();

      const after = await getProgram(programId);
      expect(after.courses[0]!.state).toBe("completed");
      expect(after.courses[1]!.state).toBe("ready");
      expect((await courseRow(program.courses[0]!.id)).completedAt).toBeInstanceOf(Date);
    });

    it("reports course progress from the topic's latest path in one read", async () => {
      const { programId, program } = await newProgram(["Progress"]);
      const topic = await seedTopicWithQuiz(db, `Progress topic ${run}`);
      await db
        .update(programCourses)
        .set({ topicId: topic.topicId })
        .where(eq(programCourses.id, program.courses[0]!.id));
      const [first] = await db
        .select()
        .from(pathModules)
        .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
        .where(and(eq(learningPaths.topicId, topic.topicId), eq(pathModules.position, 1)));
      await db
        .update(pathModules)
        .set({ masteredAt: new Date() })
        .where(eq(pathModules.id, first!.path_modules.id));

      const course = (await getProgram(programId)).courses[0]!;
      expect(course.state).toBe("in-progress");
      expect(course.progress!.masteredCount).toBe(1);
      expect(course.progress!.moduleCount).toBeGreaterThan(1);
      expect(course.progress!.label).toMatch(/mastered/);
    });

    it("gives a topic its course context, with the next course", async () => {
      const { program } = await newProgram(["Ctx One", "Ctx Two", "Ctx Three"]);
      const entry = await approvedSource();
      const { topicId } = await startCourse(program.courses[0]!.id, {
        librarySourceIds: [entry.id],
      });
      const ctx = await getCourseContextForTopic(topicId);
      expect(ctx).toMatchObject({
        programTitle: `Program ${run}`,
        courseId: program.courses[0]!.id,
        position: 1,
        courseCount: 3,
        completed: false,
      });
      expect(ctx!.next).toMatchObject({
        id: program.courses[1]!.id,
        position: 2,
        title: `Ctx Two ${run}`,
        state: "locked",
      });

      await db
        .update(programCourses)
        .set({ completedAt: new Date() })
        .where(eq(programCourses.id, program.courses[0]!.id));
      const done = await getCourseContextForTopic(topicId);
      expect(done).toMatchObject({ completed: true });
      expect(done!.next).toMatchObject({ position: 2, state: "ready" });
    });

    it("gives the last course no next, and a plain topic or bad id no context", async () => {
      const { program } = await newProgram(["Solo"]);
      const entry = await approvedSource();
      const { topicId } = await startCourse(program.courses[0]!.id, {
        librarySourceIds: [entry.id],
      });
      expect((await getCourseContextForTopic(topicId))!.next).toBeNull();

      const plain = await seedTopicWithQuiz(db, `No course ${run}`);
      expect(await getCourseContextForTopic(plain.topicId)).toBeNull();
      expect(await getCourseContextForTopic("nope")).toBeNull();
      expect(await getCourseContextForTopic(crypto.randomUUID())).toBeNull();
    });
  });
});
