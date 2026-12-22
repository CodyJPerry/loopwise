// A companion program's final project: one capstone project on the LAST section's course, locked
// until that section starts, never gating anything. Real Postgres, fake model and fetcher.
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));

import { db, pool } from "@/server/db/client";
import {
  concepts,
  courseProjects,
  learningTopics,
  programCourses,
  programs,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { COMPANION_NOTE } from "@/server/projects/prompts";
import { createCompanionProgram } from "@/server/services/companion";
import { createProgram, deleteProgram, getProgram } from "@/server/services/programs";
import {
  getProjectForCourse,
  getProjectsForToday,
  listBuildingProjects,
  listProjectsForProgram,
  requestProjectBrief,
  runProjectBrief,
  runProjectReview,
  submitProject,
  type ProjectDeps,
} from "@/server/services/projects";
import { companionFinalProjectState } from "@/lib/project-view";
import {
  BUNDLE,
  MANIFEST,
  capstoneBrief,
  insertProject,
  projectBrief,
  projectReview,
} from "./helpers/projects";
import { syntheticOutline } from "./helpers/companion";
import { FakeLlmClient } from "./helpers/fake-llm";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[companion-project.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const programIds: string[] = [];
const topicIds: string[] = [];
const NOW = new Date("2026-12-10T12:00:00Z");
const SUBMIT = { repoUrl: "https://github.com/pj-owner/pj-repo" };

type Deps = ProjectDeps & { client: FakeLlmClient };
const depsWith = (replies: unknown[]): Deps => ({
  db,
  model: "fake-opus",
  fetchRepo: async () => ({
    commitSha: "c".repeat(40),
    isPrivate: true,
    files: BUNDLE,
    manifest: MANIFEST,
  }),
  clock: () => NOW,
  client: new FakeLlmClient(replies),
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

async function companion() {
  const { programId } = await createCompanionProgram({
    outline: syntheticOutline(`pj-${run}-${programIds.length}`),
  });
  programIds.push(programId);
  const program = await getProgram(programId);
  return {
    program,
    first: program.courses[0]!,
    last: program.courses[program.courses.length - 1]!,
  };
}

/** Starts a section the way the gate counts it: it has a topic. Returns the concept ids in brief order (easier first). */
async function startSection(courseId: string) {
  const seed = await seedTopicWithQuiz(db, `PJ-${run} topic`);
  topicIds.push(seed.topicId);
  await db
    .update(programCourses)
    .set({ topicId: seed.topicId })
    .where(eq(programCourses.id, courseId));
  const rows = await db
    .select({ id: concepts.id })
    .from(concepts)
    .where(eq(concepts.topicId, seed.topicId))
    .orderBy(concepts.difficulty, concepts.name);
  return { topicId: seed.topicId, conceptIds: rows.map((r) => r.id) };
}

const sectionFacts = (views: Awaited<ReturnType<typeof getProgram>>["courses"]) =>
  views.map((c) => ({ id: c.id, state: c.state, reasons: c.reasons, completedAt: c.completedAt }));

describe("companionFinalProjectState", () => {
  const section = (title: string, started = false) => ({
    title,
    topicId: started ? "t" : null,
    completedAt: null,
  });
  it("is locked until the last section has a topic or is completed", () => {
    expect(
      companionFinalProjectState([section("A", true), section("B", true), section("C")]),
    ).toEqual({
      state: "locked",
      reason: "Start Section 3: C first.",
    });
    expect(companionFinalProjectState([section("A"), section("B"), section("C", true)])).toEqual({
      state: "available",
    });
    expect(
      companionFinalProjectState([
        section("A"),
        { title: "B", topicId: null, completedAt: new Date() },
      ]),
    ).toEqual({ state: "available" });
    expect(companionFinalProjectState([]).state).toBe("locked");
  });
});

describe.skipIf(!dbUp)("companion final project", () => {
  beforeEach(() => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    for (const id of programIds) await deleteProgram(id).catch(() => undefined);
    for (const id of topicIds) await db.delete(learningTopics).where(eq(learningTopics.id, id));
    expect(
      await db.select({ id: programs.id }).from(programs).where(inArray(programs.id, programIds)),
    ).toEqual([]);
    expect(
      await db
        .select({ id: courseProjects.id })
        .from(courseProjects)
        .where(inArray(courseProjects.programId, programIds)),
    ).toEqual([]);
    await pool.end();
  });

  it("is locked until the last section starts, then available", async () => {
    const { program, last } = await companion();
    expect(program.courses.length).toBeGreaterThan(1);
    const locked = await getProjectForCourse(last.id, depsWith([]));
    expect(locked).toMatchObject({
      companionFinal: true,
      kind: "capstone",
      state: "no-brief",
      canRequest: false,
      canSubmit: false,
      unavailableReason: `Start Section ${program.courses.length}: ${last.title} first.`,
    });
    expect(program.courses.at(-1)!.project).toMatchObject({
      companionFinal: true,
      lockedReason: `Start Section ${program.courses.length}: ${last.title} first.`,
      kind: "capstone",
    });
    const lockedError = await rejection(requestProjectBrief(last.id, depsWith([])));
    expect(lockedError.message).toMatch(/^Start Section \d+: .+ first\.$/);
    expect(enqueueMock).not.toHaveBeenCalled();
    // Locked: not offered on Today.
    expect(
      (await getProjectsForToday(depsWith([]))).filter((p) => p.programId === program.id),
    ).toEqual([]);

    await startSection(last.id);
    const open = await getProjectForCourse(last.id, depsWith([]));
    expect(open).toMatchObject({ companionFinal: true, canRequest: true, unavailableReason: null });
    await requestProjectBrief(last.id, depsWith([]));
    expect(enqueueMock).toHaveBeenCalledTimes(1);
    const [row] = await db
      .select()
      .from(courseProjects)
      .where(eq(courseProjects.courseId, last.id));
    expect(row).toMatchObject({ kind: "capstone", status: "generating", programId: program.id });
  });

  it("refuses any other section", async () => {
    const { program, first } = await companion();
    const view = await getProjectForCourse(first.id, depsWith([]));
    expect(view).toMatchObject({
      companionFinal: false,
      canRequest: false,
      unavailableReason: "Companion programs have one final project, after the last section.",
    });
    const error = await rejection(requestProjectBrief(first.id, depsWith([])));
    expect(error.code).toBe("invalid");
    expect(program.courses[0]!.project).toBeUndefined();
    const summaries = await listProjectsForProgram(program.id);
    expect(summaries.map((s) => s.courseId)).toEqual([program.courses.at(-1)!.id]);
  });

  it("writes the brief from every section, with the companion note in the user message only", async () => {
    const { program, first, last } = await companion();
    const a = await startSection(first.id);
    const b = await startSection(last.id);
    await requestProjectBrief(last.id, depsWith([]));
    const project = (
      await db.select().from(courseProjects).where(eq(courseProjects.courseId, last.id))
    )[0]!;

    const keys = ["c1", "c2", "c3"];
    const brief = capstoneBrief();
    brief.user_stories = brief.user_stories.map((s, i) => ({ ...s, concepts: [keys[i % 3]!] }));
    const deps = depsWith([brief]);
    await runProjectBrief(project.id, { lastAttempt: true }, deps);

    const request = deps.client.requests[0]!;
    expect(request.prompt).toContain(COMPANION_NOTE);
    expect(request.system).not.toContain(COMPANION_NOTE);
    for (const course of program.courses) expect(request.prompt).toContain(course.title);
    // Round robin: the first concept of section 1 is c1, the first of the last section is c2.
    expect(request.prompt).toContain("- c1:");
    expect(request.prompt).toContain("(course 1)");
    expect(request.prompt).toContain(`(course ${program.courses.length})`);

    const stored = (
      await db.select().from(courseProjects).where(eq(courseProjects.id, project.id))
    )[0]!;
    expect(stored.status).toBe("ready");
    expect(stored.conceptKeys).toMatchObject({ c1: a.conceptIds[0], c2: b.conceptIds[0] });
    expect(Object.keys(stored.conceptKeys ?? {}).length).toBeLessThanOrEqual(40);

    // An ordinary course brief sends the same system prompt and the same JSON schema.
    const ordinary = await createProgram({
      title: `PJ-${run} ordinary`,
      subject: `pj-${run}`,
      depth: "working",
      goal: "g",
      courses: [{ title: "PJ solo" }],
    });
    programIds.push(ordinary.programId);
    const solo = (await getProgram(ordinary.programId)).courses[0]!;
    await requestProjectBrief(solo.id, depsWith([]));
    const soloProject = (
      await db.select().from(courseProjects).where(eq(courseProjects.courseId, solo.id))
    )[0]!;
    const soloDeps = depsWith([projectBrief()]);
    await runProjectBrief(soloProject.id, { lastAttempt: true }, soloDeps);
    expect(soloDeps.client.requests[0]!.system).toBe(request.system);
    expect(soloDeps.client.requests[0]!.schema).toEqual(request.schema);
    expect(soloDeps.client.requests[0]!.prompt).not.toContain(COMPANION_NOTE);
  });

  it("shows on Today without ever blocking, and a review changes no section", async () => {
    const { program, last } = await companion();
    await startSection(last.id);
    const project = await insertProject(db, last.id, { kind: "capstone", brief: capstoneBrief() });
    const before = sectionFacts((await getProgram(program.id)).courses);

    const today = (await getProjectsForToday(depsWith([]))).filter(
      (p) => p.programId === program.id,
    );
    expect(today).toHaveLength(1);
    expect(today[0]).toMatchObject({
      companionFinal: true,
      kind: "capstone",
      state: "brief-ready",
      modulesMastered: false,
      courseId: last.id,
    });

    // Not Yet, then Met: neither moves a section.
    const ids = ["s1", "s2", "s3", "s4", "s5", "s6", "s7"];
    const notYet = (await submitProject(last.id, SUBMIT, depsWith([]))).submissionId;
    await runProjectReview(
      notYet,
      { lastAttempt: true },
      depsWith([projectReview({ s1: "not_yet" }, ids)]),
    );
    expect(sectionFacts((await getProgram(program.id)).courses)).toEqual(before);
    const met = (await submitProject(last.id, SUBMIT, depsWith([]))).submissionId;
    await runProjectReview(met, { lastAttempt: true }, depsWith([projectReview({}, ids)]));
    const [row] = await db.select().from(courseProjects).where(eq(courseProjects.id, project.id));
    expect(row!.metAt).toEqual(NOW);
    const after = await getProgram(program.id);
    expect(sectionFacts(after.courses)).toEqual(before);
    expect(after.courses.at(-1)!.project).toMatchObject({ state: "met", companionFinal: true });
    // Met: gone from Today.
    expect(
      (await getProjectsForToday(depsWith([]))).filter((p) => p.programId === program.id),
    ).toEqual([]);
  });

  it("labels a final project being written in the Learn strip", async () => {
    const { program, last } = await companion();
    await startSection(last.id);
    await requestProjectBrief(last.id, depsWith([]));
    const building = (await listBuildingProjects(depsWith([]))).filter(
      (b) => b.programId === program.id,
    );
    expect(building).toHaveLength(1);
    expect(building[0]!.detail).toBe("Final project: writing the brief");
    expect(building[0]!.title).toBe(`Final project: ${program.title}`);
    expect(building[0]!.href).toBe(`/programs/${program.id}/courses/${last.id}/project`);
  });
});
