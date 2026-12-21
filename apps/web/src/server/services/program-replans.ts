// Service layer: adaptive replanning. After the owner finishes a course of a program, they press
// "Check the plan against how this went". One Claude call reads how the completed courses went
// (read-only mastery data) and proposes at most 3 changes to the courses NOT yet started. The owner
// accepts all of them or dismisses the check.
//
// Rules this file keeps:
// - The call starts from an owner press (`requestReplan`); nothing runs alone.
// - It reads mastery and writes none. Started and completed courses are never changed: the model is
//   told so, `checkProgramReplan` enforces it, and `updatePlannedCourses` (the only writer) is
//   tail-only again at accept time.
// - Accepting re-checks the proposal against the program as it is now and refuses if it moved.
// - One check per completed course (a unique index; a failed check can be asked for again).
// - Companion programs have no replan.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { ProgramReplan } from "contracts";
import { callReplan } from "@/server/drafting/calls";
import type { ReplanStatus } from "@/lib/program-draft";
import { getConfig } from "@/config";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  assessments,
  conceptMastery,
  concepts,
  learningPaths,
  pathModules,
  programCourses,
  programReplans,
  programs,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { enqueue } from "@/server/jobs/boss";
import { GENERATION_RETRY, semaphoreWaitBudgetSeconds } from "@/server/jobs/generation-jobs";
import { QUEUES } from "@/server/jobs/queues";
import { getGenerationClient } from "@/server/llm/client";
import type { AttemptRecord } from "@/server/llm/generate";
import type { LlmClient } from "@/server/llm/types";
import { handleJobFailure, type JobAttemptInfo } from "@/server/services/generation";
import {
  getProgram,
  updatePlannedCourses,
  type PlannedCourseInput,
  type ProgramDetail,
} from "@/server/services/programs";

/** One proposed change, resolved against the program as it is now. */
export type ReplanChangeView = {
  op: "insert" | "edit" | "remove";
  /** Names the weak concepts the change addresses. */
  reason: string;
  /** insert: the new course goes after this course number. */
  afterPosition?: number;
  /** insert: the new course. */
  course?: { title: string; goal: string; objectives: string[]; hours: number };
  /** edit and remove: the course it targets, as it is now (absent if it is gone). */
  target?: { courseId: string; position: number; title: string };
  /** edit: the fields that change (only those present). */
  edit?: { title?: string; goal?: string; objectives?: string[]; hours?: number };
};

export type ReplanView = {
  id: string;
  programId: string;
  afterCourseId: string;
  /** Position of the completed course the check followed. */
  afterPosition: number;
  status: ReplanStatus;
  error: string | null;
  /** Null until `ready`; an empty `changes` means "No changes needed". */
  summary: string | null;
  changes: ReplanChangeView[];
  createdAt: Date;
};

export type ReplanDeps = { db?: Db; client?: LlmClient; model?: string };

/** A concept scoring below this, or flagged "needs work", counts as weak. */
export const WEAK_SCORE = 0.7;
const MAX_CONCEPTS_PER_COURSE = 40;
const CHANGED = "The program changed since this check; run it again.";

const idSchema = z.uuid();
const requireId = (id: string, what: string): string => {
  if (!idSchema.safeParse(id).success) {
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
  }
  return id;
};

const isStarted = (c: { topicId: string | null; completedAt: Date | null }) =>
  c.topicId !== null || c.completedAt !== null;

function replanJobOptions() {
  const { claudeTimeoutMs, generationConcurrency } = getConfig();
  return {
    ...GENERATION_RETRY,
    expireInSeconds:
      Math.ceil((claudeTimeoutMs * 2) / 1000) +
      semaphoreWaitBudgetSeconds(claudeTimeoutMs, generationConcurrency) +
      300,
  };
}

// ─── Requesting ──────────────────────────────────────────────────────────────

/**
 * Enqueues a check for a completed course. Refused for a companion program, a course that is not
 * completed, a course with no planned course after it, and a course that already has a check.
 */
export async function requestReplan(
  programId: string,
  courseId: string,
  deps: ReplanDeps = {},
): Promise<{ replanId: string }> {
  const db = deps.db ?? defaultDb;
  requireId(programId, "program");
  requireId(courseId, "course");
  const program = await getProgram(programId);
  if (program.companion) {
    throw new ServiceError("A program that follows an online course has no plan to adjust.");
  }
  const course = program.courses.find((c) => c.id === courseId);
  if (!course) throw new ServiceError("That course does not exist.", "not_found");
  if (course.state !== "completed") {
    throw new ServiceError("Finish this course before checking the plan against how it went.");
  }
  const hasPlannedAfter = program.courses.some(
    (c) => c.position > course.position && !c.topicId && !c.completedAt,
  );
  if (!hasPlannedAfter) {
    throw new ServiceError(
      "No planned courses are left after this one, so there is nothing to adjust.",
    );
  }

  let replanId: string;
  try {
    const [row] = await db
      .insert(programReplans)
      .values({ programId, afterCourseId: courseId })
      .returning({ id: programReplans.id });
    if (!row) throw new Error("Insert into program_replans returned no row.");
    replanId = row.id;
  } catch (error) {
    const code =
      (error as { code?: unknown })?.code ?? (error as { cause?: { code?: unknown } })?.cause?.code;
    if (code === "23505") {
      throw new ServiceError("This course already has a plan check.", "conflict");
    }
    throw error;
  }
  try {
    await enqueue(QUEUES.replanProgram, { replanId }, replanJobOptions());
  } catch (error) {
    console.error("[replan] could not queue the job:", error);
    await db
      .update(programReplans)
      .set({ status: "failed", error: "Could not start the check. Try again." })
      .where(eq(programReplans.id, replanId));
    throw new ServiceError("Could not start the check. Try again.", "unavailable");
  }
  return { replanId };
}

// ─── Reading ─────────────────────────────────────────────────────────────────

function resolveChanges(
  proposal: ProgramReplan | null,
  program: ProgramDetail,
): ReplanChangeView[] {
  if (!proposal) return [];
  return proposal.changes.map((change): ReplanChangeView => {
    if (change.op === "insert") {
      return {
        op: "insert",
        reason: change.reason,
        afterPosition: change.after_position,
        ...(change.course
          ? {
              course: {
                title: change.course.title,
                goal: change.course.goal,
                objectives: change.course.objectives,
                hours: change.course.hours,
              },
            }
          : {}),
      };
    }
    const target = program.courses.find((c) => c.id === change.course_id);
    const view: ReplanChangeView = {
      op: change.op,
      reason: change.reason,
      ...(target
        ? { target: { courseId: target.id, position: target.position, title: target.title } }
        : {}),
    };
    if (change.op === "edit") {
      view.edit = {
        ...(change.title !== undefined ? { title: change.title } : {}),
        ...(change.goal !== undefined ? { goal: change.goal } : {}),
        ...(change.objectives !== undefined ? { objectives: change.objectives } : {}),
        ...(change.hours !== undefined ? { hours: change.hours } : {}),
      };
    }
    return view;
  });
}

/** The program's checks, newest first (queued, running, ready, failed and decided). */
export async function listReplans(programId: string, deps: ReplanDeps = {}): Promise<ReplanView[]> {
  const db = deps.db ?? defaultDb;
  requireId(programId, "program");
  const rows = await db
    .select()
    .from(programReplans)
    .where(eq(programReplans.programId, programId))
    .orderBy(desc(programReplans.createdAt));
  if (rows.length === 0) return [];
  const program = await getProgram(programId);
  return rows.map((row) => ({
    id: row.id,
    programId: row.programId,
    afterCourseId: row.afterCourseId,
    afterPosition: program.courses.find((c) => c.id === row.afterCourseId)?.position ?? 0,
    status: row.status,
    error: row.error,
    summary: row.proposal?.summary ?? null,
    changes: resolveChanges(row.proposal, program),
    createdAt: row.createdAt,
  }));
}

/** Ready checks across programs, newest first, for Today. */
export async function listReadyReplans(
  deps: ReplanDeps = {},
): Promise<{ replanId: string; programId: string; programTitle: string; changeCount: number }[]> {
  const db = deps.db ?? defaultDb;
  const rows = await db
    .select({
      replanId: programReplans.id,
      programId: programReplans.programId,
      programTitle: programs.title,
      proposal: programReplans.proposal,
    })
    .from(programReplans)
    .innerJoin(programs, eq(programs.id, programReplans.programId))
    .where(eq(programReplans.status, "ready"))
    .orderBy(desc(programReplans.createdAt));
  // A proposal with no changes is "No changes needed": nothing for Today to ask the owner about.
  return rows
    .map((r) => ({
      replanId: r.replanId,
      programId: r.programId,
      programTitle: r.programTitle,
      changeCount: r.proposal?.changes.length ?? 0,
    }))
    .filter((r) => r.changeCount > 0);
}

// ─── Deciding ────────────────────────────────────────────────────────────────

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function lockReplan(tx: Tx, replanId: string) {
  requireId(replanId, "plan check");
  const locked = await tx.execute(
    sql`select id from program_replans where id = ${replanId} for update`,
  );
  if ((locked as unknown as { rows: unknown[] }).rows.length === 0) {
    throw new ServiceError("That plan check does not exist.", "not_found");
  }
  const [row] = await tx.select().from(programReplans).where(eq(programReplans.id, replanId));
  if (!row) throw new ServiceError("That plan check does not exist.", "not_found");
  return row;
}

/**
 * Applies a `ready` proposal to the planned tail in one transaction, through `updatePlannedCourses`
 * (tail-only). Refused with "The program changed since this check; run it again." when a named
 * course is now started or gone, or an insert point moved into the started courses.
 */
export async function acceptReplan(
  replanId: string,
  deps: ReplanDeps = {},
): Promise<{ programId: string }> {
  const db = deps.db ?? defaultDb;
  return db.transaction(async (tx) => {
    const replan = await lockReplan(tx, replanId);
    if (replan.status !== "ready" || !replan.proposal) {
      throw new ServiceError("This plan check is not waiting for a decision.");
    }
    const { programId } = replan;
    // The same program lock updatePlannedCourses takes, so a start cannot slip in between.
    await tx.execute(sql`select id from programs where id = ${programId} for update`);
    const rows = await tx
      .select()
      .from(programCourses)
      .where(eq(programCourses.programId, programId))
      .orderBy(programCourses.position);
    const startedCount = rows.findIndex((c) => !isStarted(c));
    const prefix = startedCount === -1 ? rows.length : startedCount;
    const plannedRows = rows.slice(prefix);
    const plannedById = new Map(plannedRows.map((c) => [c.id, c]));

    type Slot = PlannedCourseInput & { key: string; removed?: boolean };
    const slots: Slot[] = plannedRows.map((c) => ({
      key: c.id,
      id: c.id,
      title: c.title,
      goal: c.goal,
    }));
    const patches = new Map<string, Partial<PlannedCourseInput>>();
    const removed = new Set<string>();
    const inserts: { afterPosition: number; item: PlannedCourseInput }[] = [];

    for (const change of replan.proposal.changes) {
      if (change.op === "insert") {
        const after = change.after_position;
        if (!change.course || after === undefined || after < prefix || after > rows.length) {
          throw new ServiceError(CHANGED);
        }
        inserts.push({
          afterPosition: after,
          item: {
            title: change.course.title,
            goal: change.course.goal,
            objectives: change.course.objectives,
            hours: change.course.hours,
            whyHere: change.course.why_here || null,
            plannedSourceIds: [],
          },
        });
        continue;
      }
      const target = change.course_id ? plannedById.get(change.course_id) : undefined;
      if (!target) throw new ServiceError(CHANGED);
      if (change.op === "remove") {
        removed.add(target.id);
      } else {
        patches.set(target.id, {
          ...(change.title !== undefined ? { title: change.title } : {}),
          ...(change.goal !== undefined ? { goal: change.goal } : {}),
          ...(change.objectives !== undefined ? { objectives: change.objectives } : {}),
          ...(change.hours !== undefined ? { hours: change.hours } : {}),
        });
      }
    }

    // Inserts anchor on the course that sits at `afterPosition` NOW (prefix itself means the head
    // of the tail), and keep the order the model gave when several share an anchor.
    const withInserts: Slot[] = [];
    const insertsAfter = (position: number) =>
      inserts.filter((i) => i.afterPosition === position).map((i) => ({ ...i.item, key: "new" }));
    withInserts.push(...insertsAfter(prefix));
    for (const [index, slot] of slots.entries()) {
      withInserts.push({ ...slot, ...patches.get(slot.key) });
      withInserts.push(...insertsAfter(prefix + index + 1));
    }
    const finalTail = withInserts
      .filter((s) => !removed.has(s.key))
      .map(({ key: _key, ...item }) => item);

    await updatePlannedCourses(programId, finalTail, { tx });
    await tx
      .update(programReplans)
      .set({ status: "accepted", decidedAt: new Date() })
      .where(eq(programReplans.id, replanId));
    return { programId };
  });
}

export async function dismissReplan(
  replanId: string,
  deps: ReplanDeps = {},
): Promise<{ programId: string }> {
  const db = deps.db ?? defaultDb;
  return db.transaction(async (tx) => {
    const replan = await lockReplan(tx, replanId);
    if (replan.status !== "ready") {
      throw new ServiceError("This plan check is not waiting for a decision.");
    }
    await tx
      .update(programReplans)
      .set({ status: "dismissed", decidedAt: new Date() })
      .where(eq(programReplans.id, replanId));
    return { programId: replan.programId };
  });
}

// ─── Job ─────────────────────────────────────────────────────────────────────

type CourseMastery = {
  position: number;
  title: string;
  concepts: { name: string; score: number; attempts: number; needsWork: boolean }[];
  notYetCount: number;
};

/** Read-only: every concept of a completed course's topic with its mastery, and its Not Yet count. */
async function readMastery(
  db: Db,
  program: ProgramDetail,
  uptoPosition: number,
): Promise<CourseMastery[]> {
  const result: CourseMastery[] = [];
  for (const course of program.courses) {
    if (course.position > uptoPosition || !course.topicId || course.state !== "completed") continue;
    const rows = await db
      .select({
        name: concepts.name,
        score: sql<number>`coalesce(${conceptMastery.score}, 0)`,
        attempts: sql<number>`coalesce(${conceptMastery.attempts}, 0)`,
        needsWork: sql<boolean>`${conceptMastery.needsWorkSince} is not null`,
      })
      .from(concepts)
      .leftJoin(conceptMastery, eq(conceptMastery.conceptId, concepts.id))
      .where(eq(concepts.topicId, course.topicId));
    const [{ notYet } = { notYet: 0 }] = await db
      .select({ notYet: sql<number>`count(*)::int` })
      .from(assessments)
      .innerJoin(pathModules, eq(pathModules.id, assessments.moduleId))
      .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
      .where(and(eq(learningPaths.topicId, course.topicId), eq(assessments.status, "not_yet")));
    result.push({
      position: course.position,
      title: course.title,
      notYetCount: notYet,
      concepts: rows
        .map((r) => ({
          name: r.name,
          score: Number(r.score),
          attempts: Number(r.attempts),
          needsWork: Boolean(r.needsWork),
        }))
        .sort((a, b) => a.score - b.score)
        .slice(0, MAX_CONCEPTS_PER_COURSE),
    });
  }
  return result;
}

const isWeak = (c: CourseMastery["concepts"][number]) => c.score < WEAK_SCORE || c.needsWork;

export function masteryText(courses: CourseMastery[]): string {
  if (courses.length === 0) return "(no completed courses with concept data)";
  return courses
    .map((course) => {
      const lines = course.concepts.map(
        (c) =>
          `  ${c.name} | score ${c.score.toFixed(2)} | ${c.attempts} attempts${c.needsWork ? " | needs work" : ""}`,
      );
      return [
        `Course ${course.position}: ${course.title} (Not Yet results: ${course.notYetCount})`,
        "  Each line: concept | mastery score 0 to 1 | attempts",
        ...(lines.length > 0 ? lines : ["  (no concepts)"]),
      ].join("\n");
    })
    .join("\n\n");
}

/** Job handler: build the read-only mastery summary, call, validate, store. */
export async function runReplan(
  replanId: string,
  info: JobAttemptInfo = { lastAttempt: true },
  deps: ReplanDeps = {},
): Promise<void> {
  const db = deps.db ?? defaultDb;
  const [row] = await db.select().from(programReplans).where(eq(programReplans.id, replanId));
  if (!row || (row.status !== "queued" && row.status !== "running")) return;
  const markFailed = (message: string) =>
    db
      .update(programReplans)
      .set({ status: "failed", error: message })
      .where(
        and(eq(programReplans.id, replanId), inArray(programReplans.status, ["queued", "running"])),
      )
      .then(() => undefined);

  const calls: Record<string, unknown>[] = [];
  const record = async (a: AttemptRecord) => {
    calls.push({ stage: a.stage, attempt: a.attempt, ok: a.validationOk, latencyMs: a.latencyMs });
  };
  try {
    await db
      .update(programReplans)
      .set({ status: "running", error: null })
      .where(eq(programReplans.id, replanId));
    const program = await getProgram(row.programId);
    const after = program.courses.find((c) => c.id === row.afterCourseId);
    if (!after) throw new ServiceError("That course no longer exists.");
    const planned = program.courses.filter((c) => !c.topicId && !c.completedAt);
    if (planned.length === 0) {
      // Nothing left to change: a clean "no changes" answer without spending a call.
      await db
        .update(programReplans)
        .set({
          status: "ready",
          proposal: {
            summary: "Every course has started, so there is nothing to adjust.",
            changes: [],
          },
        })
        .where(eq(programReplans.id, replanId));
      return;
    }
    const mastery = await readMastery(db, program, after.position);
    const weak = mastery.flatMap((m) => m.concepts.filter(isWeak).map((c) => c.name));
    const startedCount = program.courses.length - planned.length;
    const config = getConfig();
    const { plan } = await callReplan(
      {
        title: program.title,
        goal: program.goal ?? "",
        depth: program.depth,
        completedPosition: after.position,
        courseCount: program.courses.length,
        startedCount,
        mastery: masteryText(mastery),
        planned: planned
          .map(
            (c) => `${c.id} | ${c.position} | ${c.title} | ${c.hours ?? "?"} h | ${c.goal ?? ""}`,
          )
          .join("\n"),
        check: {
          courseCount: program.courses.length,
          startedCount,
          unstartedCourseIds: planned.map((c) => c.id),
          protectedCourseIds: program.courses.length > 0 ? [program.courses.at(-1)!.id] : [],
          weakConceptNames: weak,
          existingTitles: program.courses.map((c) => c.title),
          libraryIds: [],
          researchUrls: [],
        },
      },
      {
        client: deps.client ?? getGenerationClient(),
        model: deps.model ?? config.models.generation,
        record,
      },
    );
    await db
      .update(programReplans)
      .set({ status: "ready", proposal: plan, error: null })
      .where(and(eq(programReplans.id, replanId), eq(programReplans.status, "running")));
  } catch (error) {
    await handleJobFailure(`replan ${replanId}`, error, info, {
      fail: markFailed,
      note: async () => undefined,
    });
  }
}

/**
 * Marks checks caught mid-call, and queued checks whose job is gone, as failed. `waiting` holds the
 * replan ids that still have a waiting job. Called by the startup sweep.
 */
export async function failInterruptedReplans(
  db: Db,
  waiting: ReadonlySet<string> = new Set(),
  /** Tests only: touch just these ids (the development database is shared). */
  onlyIds?: string[],
): Promise<number> {
  const rows = await db
    .select({ id: programReplans.id })
    .from(programReplans)
    .where(
      and(
        inArray(programReplans.status, ["queued", "running"]),
        onlyIds ? inArray(programReplans.id, onlyIds) : undefined,
      ),
    );
  const gone = rows.filter((r) => !waiting.has(r.id)).map((r) => r.id);
  if (gone.length === 0) return 0;
  await db
    .update(programReplans)
    .set({ status: "failed", error: "Interrupted; try again" })
    .where(inArray(programReplans.id, gone));
  return gone.length;
}
