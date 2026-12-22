// Milestone D foundation against real Postgres: the migration's capstone backfill, acceptDraft
// writing course kinds, the startup sweep of project rows, and config defaults. No Claude, no
// network. Every row is tagged PJ- and removed through the service delete paths.
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

import { db, pool } from "@/server/db/client";
import {
  courseProjects,
  programCourses,
  programDrafts,
  programs,
  projectSubmissions,
} from "@/server/db/schema";
import { getConfig } from "@/config";
import { QUEUES, type QueueName } from "@/server/jobs/queues";
import { sweepOrphanedProjectJobs, type SweepQueue } from "@/server/jobs/sweep";
import { acceptDraft } from "@/server/services/program-drafts";
import { failInterruptedProjects } from "@/server/services/projects";
import { createProgram, deleteProgram, getProgram } from "@/server/services/programs";
import { validDraft } from "./helpers/drafts";
import { insertProject, insertSubmission } from "./helpers/projects";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[projects-foundation.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const programIds: string[] = [];
const draftIds: string[] = [];

async function seedDraft() {
  const draft = validDraft();
  draft.title = `PJ-${run} drafted`;
  const [row] = await db
    .insert(programDrafts)
    .values({ subject: `pj-${run}`, depth: "working", intake: {}, status: "ready", draft })
    .returning();
  draftIds.push(row!.id);
  return row!;
}

async function plainProgram(title: string, courses = 2) {
  const { programId } = await createProgram({
    title: `PJ-${run} ${title}`,
    subject: `pj-${run}`,
    depth: "working",
    goal: "A goal",
    courses: Array.from({ length: courses }, (_, i) => ({ title: `Course ${i + 1}` })),
  });
  programIds.push(programId);
  return getProgram(programId);
}

describe.skipIf(!dbUp)("projects foundation", () => {
  afterAll(async () => {
    for (const id of programIds) await deleteProgram(id).catch(() => undefined);
    if (draftIds.length) await db.delete(programDrafts).where(inArray(programDrafts.id, draftIds));
    const left = await db
      .select({ id: programs.id })
      .from(programs)
      .where(inArray(programs.id, programIds));
    expect(left).toEqual([]);
    expect(
      await db
        .select({ id: programDrafts.id })
        .from(programDrafts)
        .where(inArray(programDrafts.id, draftIds)),
    ).toEqual([]);
    await pool.end();
  });

  it("writes each course's kind when a draft is accepted", async () => {
    const draft = await seedDraft();
    const { programId } = await acceptDraft(draft.id, { db });
    programIds.push(programId);
    const program = await getProgram(programId);
    expect(program.courses.map((c) => c.kind)).toEqual([
      "core",
      "core",
      "core",
      "core",
      "capstone",
    ]);
    const stored = await db
      .select({ kind: programCourses.kind })
      .from(programCourses)
      .where(eq(programCourses.programId, programId));
    expect(stored.filter((r) => r.kind === "capstone")).toHaveLength(1);
  });

  it("defaults a hand-built course to core", async () => {
    const program = await plainProgram("hand built");
    expect(program.courses.every((c) => c.kind === "core")).toBe(true);
  });

  it("backfills the capstone of a program drafted earlier, by title, and nothing else", async () => {
    const draft = await seedDraft();
    // A program drafted before kind existed: every course is "core", and one was renamed.
    const { programId } = await acceptDraft(draft.id, { db });
    programIds.push(programId);
    await db
      .update(programCourses)
      .set({ kind: "core" })
      .where(eq(programCourses.programId, programId));
    const [other] = await db
      .select({ id: programCourses.id })
      .from(programCourses)
      .where(eq(programCourses.programId, programId))
      .orderBy(programCourses.position)
      .limit(1);
    await db
      .update(programCourses)
      .set({ title: "Renamed by hand" })
      .where(eq(programCourses.id, other!.id));

    const file = readFileSync(
      path.join(import.meta.dirname, "..", "drizzle", "0011_spotty_black_crow.sql"),
      "utf8",
    );
    const backfill = file.slice(file.indexOf('UPDATE "program_courses"'));
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(backfill);
      const { rows } = await client.query<{ title: string; kind: string }>(
        "select title, kind from program_courses where program_id = $1 order by position",
        [programId],
      );
      expect(rows.filter((r) => r.kind === "capstone").map((r) => r.title)).toEqual([
        "Capstone project",
      ]);
      expect(rows.find((r) => r.title === "Renamed by hand")?.kind).toBe("core");
    } finally {
      await client.query("rollback");
      client.release();
    }
  });

  it("fails project rows that lost their job, and leaves waiting ones", async () => {
    const program = await plainProgram("sweep", 3);
    const [a, b, c] = program.courses;
    const generating = await insertProject(db, a!.id, { status: "generating" });
    const waitingBrief = await insertProject(db, b!.id, { status: "generating" });
    const ready = await insertProject(db, c!.id);
    const fetching = await insertSubmission(db, ready.id, { status: "fetching" });
    const done = await insertSubmission(db, ready.id, { status: "ready" });

    const count = await failInterruptedProjects(
      db,
      { briefs: new Set([waitingBrief.id]), submissions: new Set() },
      { projects: [generating.id, waitingBrief.id, ready.id], submissions: [fetching.id, done.id] },
    );
    expect(count).toBe(2);
    const project = async (id: string) =>
      (await db.select().from(courseProjects).where(eq(courseProjects.id, id)))[0]!;
    const submission = async (id: string) =>
      (await db.select().from(projectSubmissions).where(eq(projectSubmissions.id, id)))[0]!;
    expect(await project(generating.id)).toMatchObject({
      status: "failed",
      error: "Interrupted; try again",
    });
    expect((await project(waitingBrief.id)).status).toBe("generating");
    expect((await project(ready.id)).status).toBe("ready");
    expect(await submission(fetching.id)).toMatchObject({
      status: "failed",
      error: "Interrupted; try again",
    });
    expect((await submission(done.id)).status).toBe("ready");
  });

  it("cancels active project jobs in the sweep and never re-queues", async () => {
    const cancelled: [string, string[]][] = [];
    const queue: SweepQueue = {
      activeJobIds: async (name: QueueName) =>
        name === QUEUES.reviewProjectSubmission ? ["j1", "j2"] : [],
      cancel: async (name: QueueName, ids: string[]) => {
        cancelled.push([name, ids]);
      },
      waitingKeys: async () => new Set<string>(),
      enqueue: async () => {
        throw new Error("must not enqueue");
      },
    };
    // An empty scope: the real function would otherwise touch rows other tests own.
    const result = await sweepOrphanedProjectJobs(db, queue, { projects: [], submissions: [] });
    expect(cancelled).toEqual([[QUEUES.reviewProjectSubmission, ["j1", "j2"]]]);
    expect(result).toEqual({ cancelledJobs: 2, failedRows: 0 });
  });

  it("has config defaults for the repo fetch limits", () => {
    const config = getConfig({} as NodeJS.ProcessEnv);
    expect(config.projects).toEqual({
      ghPath: "gh",
      repoMaxMb: 50,
      reviewMaxFiles: 200,
      reviewMaxBytes: 400_000,
    });
    expect(config.models.review).toBe("claude-opus-5-5");
  });
});
