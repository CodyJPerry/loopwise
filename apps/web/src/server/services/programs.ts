// Service layer: programs and courses.
//
// A program is a subject taught as an ordered list of gated courses. A course is a row here until
// it is started; starting it creates an ordinary learning topic and links it, so sources, the
// concept map, module gates, assessments and review all work inside a course unchanged.
//
// Rules this file keeps:
// - Course N opens when course N-1 is completed (lib/course-state.ts). Completion is recorded in
//   `program_courses.completed_at`, written once and sticky, in the transaction that masters a
//   topic's last module (`syncCourseCompletion`), and healed on read for topics mastered earlier.
// - Started courses (with a topic, or completed) are a fixed prefix of the list, so editing only
//   ever touches the planned tail and "a started course is never locked" holds by construction.
// - A topic belongs to at most one course; nothing here adopts an existing topic.
// - No model calls and no fetching: starting a course goes through `addLibrarySourcesToTopic`.
import { companionFinalProjectState, type ProjectSummary } from "@/lib/project-view";
import { courseProjectGate, loadProjectFacts, projectSummaryFor } from "./project-gate";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  GOAL_MAX_LENGTH,
  MAX_COURSES,
  PROGRAM_DEPTHS,
  TITLE_MAX_LENGTH,
  decideCourseState,
  topicDepthFor,
  type CourseState,
  type ProgramDepth,
} from "@/lib/course-state";
import {
  buildOutlineMarkdown,
  instructorFromGoal,
  lessonDurationSeconds,
  lessonMinutesFromSeconds,
  type PlanCompanion,
} from "@/lib/companion";
import { describeTopicProgress } from "@/lib/next-step";
import { SUBJECT_MAX_LENGTH, normalizeSubject } from "@/lib/subjects";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  courseProjects,
  learningTopics,
  librarySources,
  programCourses,
  programLessons,
  programs,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { addLibrarySourcesToTopic, approvedEntries } from "@/server/services/library";
import { PASTE_TITLE_MAX, addPasteSource } from "@/server/services/sources";
import { createTopic, deleteTopic, listTopicProgress } from "@/server/services/topics";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// ─── Types ───────────────────────────────────────────────────────────────────

/** One lesson of a companion program's section, from the course's public outline. */
export type LessonView = {
  id: string;
  /** From 1 within the section. */
  position: number;
  title: string;
  /** The lesson page on the course site; the app only links to it. */
  url: string;
  description: string | null;
  startSeconds: number | null;
  endSeconds: number | null;
  durationSeconds: number | null;
  /** Whole minutes, at least 1; null when the outline has no timings. */
  minutes: number | null;
  watchedAt: Date | null;
};

export type CourseView = {
  id: string;
  position: number;
  title: string;
  goal: string | null;
  topicId: string | null;
  completedAt: Date | null;
  state: CourseState;
  reasons: string[];
  progress: {
    moduleCount: number;
    masteredCount: number;
    label: string | null;
    status: string;
  } | null;
  /** Companion programs only: the section's lessons in order. */
  lessons?: LessonView[];
  /** Drafted programs only (null for a course typed by hand). */
  objectives?: string[] | null;
  hours?: number | null;
  whyHere?: string | null;
  /**
   * Library entries planned for this course (any status). The start picker preselects the ones
   * that are approved now; the rest show "Approve in Sources to use".
   */
  plannedSourceIds?: string[];
  /** "capstone" for the closing course of a drafted program, else "core". */
  kind?: "core" | "capstone";
  /**
   * The course project of an ordinary program's course, or a companion program's final project
   * (on its last section only). Absent for the other sections of a companion.
   */
  project?: ProjectSummary;
};

export type ProgramSummary = {
  id: string;
  title: string;
  subject: string;
  depth: ProgramDepth;
  goal: string | null;
  courseCount: number;
  completedCount: number;
  /** The first course that is not completed. */
  current: Pick<CourseView, "id" | "position" | "title" | "state" | "topicId"> | null;
  /** Set for a program that follows an online course; absent for ordinary programs. */
  companion?: CompanionSummary;
  /** The "done when" checks of a drafted program's goal; null for a program typed by hand. */
  goalChecks?: string[] | null;
  /** True when the program was created from an accepted draft (replanning applies). */
  drafted?: boolean;
};

/** What the Learn list, Today and the program page need to know about a companion program. */
export type CompanionSummary = {
  site: string;
  url: string;
  lessonCount: number;
  watchedCount: number;
  /** The first unwatched lesson in course order, or null when everything is watched. */
  nextLesson: {
    id: string;
    title: string;
    url: string;
    minutes: number | null;
    sectionPosition: number;
  } | null;
  /** The program's `updated_at`: bumped by watched marks and by starting a section. */
  lastActiveAt: Date;
};

export type ProgramDetail = ProgramSummary & { courses: CourseView[]; createdAt: Date };

/** Thrown by `startCourse` when the course started but a source could not be queued. */
export class CourseStartedPartiallyError extends ServiceError {
  constructor(
    message: string,
    readonly topicId: string,
  ) {
    super(message, "unavailable");
    this.name = "CourseStartedPartiallyError";
  }
}

const ALREADY_STARTED = "This course has already started.";
const COMPANION_NOT_EDITABLE =
  "This program follows its course, so its sections come from the course outline.";
const CANNOT_EDIT_STARTED = "That course has already started and cannot be edited.";

// ─── Validation ──────────────────────────────────────────────────────────────

const idSchema = z.uuid();

function requireId(id: string, what: string): string {
  if (!idSchema.safeParse(id).success)
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
  return id;
}

const goalSchema = z
  .string()
  .trim()
  .max(GOAL_MAX_LENGTH, `Keep the goal under ${GOAL_MAX_LENGTH} characters.`)
  .nullish()
  .transform((goal) => (goal ? goal : null));

const programTitleSchema = z
  .string()
  .trim()
  .min(1, "Give the program a title.")
  .max(TITLE_MAX_LENGTH, `Keep the title under ${TITLE_MAX_LENGTH} characters.`);

const subjectSchema = z
  .string()
  .transform(normalizeSubject)
  .pipe(
    z
      .string()
      .min(1, "Add a subject.")
      .max(SUBJECT_MAX_LENGTH, `Keep the subject under ${SUBJECT_MAX_LENGTH} characters.`),
  );

const depthSchema = z.enum(PROGRAM_DEPTHS, { error: "Pick a depth: overview, working or deep." });

const courseInputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give every course a title.")
    .max(TITLE_MAX_LENGTH, `Keep each course title under ${TITLE_MAX_LENGTH} characters.`),
  goal: goalSchema,
});

const programFieldsSchema = z.object({
  title: programTitleSchema,
  subject: subjectSchema,
  depth: depthSchema,
  goal: goalSchema,
});

const coursesSchema = z
  .array(courseInputSchema)
  .min(1, "Add at least one course.")
  .max(MAX_COURSES, `Use at most ${MAX_COURSES} courses.`);

const createInputSchema = programFieldsSchema.extend({ courses: coursesSchema });

/** A ServiceError that also says which form field it belongs to (null for none). */
export class ProgramFieldError extends ServiceError {
  constructor(
    message: string,
    readonly field: "title" | "subject" | "depth" | "goal" | "courses" | null,
  ) {
    super(message, "invalid");
    this.name = "ProgramFieldError";
  }
}

const PROGRAM_FIELDS = ["title", "subject", "depth", "goal"] as const;

/** Program fields keep their own name; everything else in the input is the course list. */
function parseOrServiceError<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const head = issue?.path[0];
  const field = PROGRAM_FIELDS.find((name) => name === head) ?? "courses";
  throw new ProgramFieldError(issue?.message ?? "Check the form.", field);
}

// ─── Reading programs ────────────────────────────────────────────────────────

type CourseRow = typeof programCourses.$inferSelect;

/**
 * Programs with every course's state, from a fixed number of queries (no per-course reads). A
 * course whose topic is fully mastered but has no `completed_at` yet is completed here, so a
 * topic mastered before it was linked heals on the next read.
 */
async function loadDetails(db: Db, where?: SQL): Promise<ProgramDetail[]> {
  const programRows = await db
    .select()
    .from(programs)
    .where(where)
    .orderBy(desc(programs.updatedAt), asc(programs.createdAt));
  if (programRows.length === 0) return [];

  const courseRows = await db
    .select()
    .from(programCourses)
    .where(
      inArray(
        programCourses.programId,
        programRows.map((p) => p.id),
      ),
    )
    .orderBy(asc(programCourses.programId), asc(programCourses.position));

  const lessonsByCourse = await loadLessons(
    db,
    programRows.filter((p) => p.companionUrl !== null).map((p) => p.id),
    courseRows,
  );

  const topicIds = courseRows.flatMap((c) => (c.topicId ? [c.topicId] : []));
  const topicInfo = new Map<string, { generationStatus: string; sourceCount: number }>();
  if (topicIds.length > 0) {
    const rows = await db
      .select({
        id: learningTopics.id,
        generationStatus: learningTopics.generationStatus,
        sourceCount: sql<number>`(select count(*)::int from sources s where s.topic_id = "learning_topics"."id")`,
      })
      .from(learningTopics)
      .where(inArray(learningTopics.id, topicIds));
    for (const r of rows) topicInfo.set(r.id, r);
  }
  // Projects gate every course of an ordinary program (never a companion's). A companion program
  // has one final project, on its last section's course, that gates nothing.
  const lastCourseOf = new Map<string, string>();
  for (const c of courseRows) lastCourseOf.set(c.programId, c.id);
  const companionProgramIds = new Set(
    programRows.filter((p) => p.companionUrl !== null).map((p) => p.id),
  );
  const projectFacts = await loadProjectFacts(
    db,
    courseRows
      .filter(
        (c) => !companionProgramIds.has(c.programId) || lastCourseOf.get(c.programId) === c.id,
      )
      .map((c) => c.id),
  );
  // One read for every topic's latest-path progress, shared with the Topics page.
  const progressByTopic = topicIds.length > 0 ? await listTopicProgress() : new Map();
  const now = new Date();

  const byProgram = new Map<string, CourseRow[]>();
  for (const row of courseRows) {
    byProgram.set(row.programId, [...(byProgram.get(row.programId) ?? []), row]);
  }
  const details: ProgramDetail[] = [];
  for (const program of programRows) {
    const rows = byProgram.get(program.id) ?? [];
    const courses: CourseView[] = [];
    const isCompanion = program.companionUrl !== null;
    let previous: GateInput["previous"] = null;
    for (const row of rows) {
      const lessons = isCompanion ? (lessonsByCourse.get(row.id) ?? []) : undefined;
      const topicProgress = row.topicId ? (progressByTopic.get(row.topicId) ?? null) : null;
      const counts = topicProgress
        ? { moduleCount: topicProgress.moduleCount, masteredCount: topicProgress.masteredCount }
        : null;

      const courseKind = row.kind === "capstone" ? "capstone" : "core";
      const gate = isCompanion ? null : courseProjectGate(courseKind, projectFacts.get(row.id));
      let completedAt = row.completedAt;
      const masteredAll =
        counts !== null && counts.moduleCount > 0 && counts.masteredCount === counts.moduleCount;
      // A course with a required project is finished by mastery and a Met review together; a
      // course with no topic is finished by the Met review alone.
      const finished =
        gate === null ? masteredAll : gate.met && (masteredAll || row.topicId === null);
      if (!completedAt && finished) {
        completedAt = await healCompletion(db, row, now);
      }
      const { state, reasons } = decideCourseState({
        position: row.position,
        title: row.title,
        completedAt,
        topicId: row.topicId,
        previous,
        topicProgress: counts,
        companion: lessons
          ? {
              lessonCount: lessons.length,
              watchedCount: lessons.filter((l) => l.watchedAt !== null).length,
            }
          : null,
        project: gate,
      });

      let progress: CourseView["progress"] = null;
      const info = row.topicId ? topicInfo.get(row.topicId) : undefined;
      if (info) {
        const described = describeTopicProgress(
          {
            generationStatus: info.generationStatus as
              "idle" | "mapping" | "pathing" | "ready" | "failed",
            sourceCount: info.sourceCount,
            moduleCount: counts?.moduleCount ?? 0,
            masteredCount: counts?.masteredCount ?? 0,
            currentPosition: topicProgress?.current?.position ?? null,
            assessment: topicProgress?.assessment ?? null,
          },
          now,
        );
        progress = {
          moduleCount: counts?.moduleCount ?? 0,
          masteredCount: counts?.masteredCount ?? 0,
          label: described.progress,
          status: described.status,
        };
      }

      courses.push({
        id: row.id,
        position: row.position,
        title: row.title,
        goal: row.goal,
        topicId: row.topicId,
        completedAt,
        state,
        reasons,
        progress,
        ...(lessons ? { lessons } : {}),
        objectives: row.objectives,
        hours: row.hours,
        whyHere: row.whyHere,
        plannedSourceIds: row.plannedSourceIds,
        kind: courseKind,
        ...(isCompanion && lastCourseOf.get(program.id) !== row.id
          ? {}
          : {
              project: projectSummaryFor(
                {
                  id: row.id,
                  programId: row.programId,
                  kind: isCompanion ? "capstone" : courseKind,
                },
                projectFacts.get(row.id),
                isCompanion ? companionFinal(rows) : undefined,
              ),
            }),
      });
      previous = { position: row.position, title: row.title, completedAt, topicId: row.topicId };
    }

    const current = courses.find((c) => c.state !== "completed") ?? null;
    const allLessons = courses.flatMap((c) => c.lessons ?? []);
    details.push({
      id: program.id,
      title: program.title,
      subject: program.subject,
      depth: program.depth,
      goal: program.goal,
      goalChecks: program.goalChecks,
      drafted: program.draftedFrom !== null,
      courseCount: courses.length,
      completedCount: courses.filter((c) => c.state === "completed").length,
      current: current
        ? {
            id: current.id,
            position: current.position,
            title: current.title,
            state: current.state,
            topicId: current.topicId,
          }
        : null,
      ...(program.companionUrl !== null
        ? {
            companion: {
              site: program.companionSite ?? "",
              url: program.companionUrl,
              lessonCount: allLessons.length,
              watchedCount: allLessons.filter((l) => l.watchedAt !== null).length,
              nextLesson: nextUnwatched(courses),
              lastActiveAt: program.updatedAt,
            },
          }
        : {}),
      courses,
      createdAt: program.createdAt,
    });
  }
  return details;
}

function nextUnwatched(courses: CourseView[]): CompanionSummary["nextLesson"] {
  for (const course of courses) {
    const lesson = course.lessons?.find((l) => l.watchedAt === null);
    if (lesson) {
      return {
        id: lesson.id,
        title: lesson.title,
        url: lesson.url,
        minutes: lesson.minutes,
        sectionPosition: course.position,
      };
    }
  }
  return null;
}

type GateInput = Parameters<typeof decideCourseState>[0];

/** The final project's lock (from the last section), for a companion program's last course. */
function companionFinal(sections: CourseRow[]): { lockedReason: string | null } {
  const state = companionFinalProjectState(sections);
  return { lockedReason: state.state === "locked" ? state.reason : null };
}

/** Lessons of every course of the given companion programs, in order, as views. */
async function loadLessons(
  db: Db,
  companionProgramIds: string[],
  courseRows: CourseRow[],
): Promise<Map<string, LessonView[]>> {
  const courseIds = courseRows
    .filter((c) => companionProgramIds.includes(c.programId))
    .map((c) => c.id);
  const byCourse = new Map<string, LessonView[]>();
  if (courseIds.length === 0) return byCourse;
  const rows = await db
    .select()
    .from(programLessons)
    .where(inArray(programLessons.courseId, courseIds))
    .orderBy(asc(programLessons.courseId), asc(programLessons.position));
  for (const row of rows) {
    const durationSeconds = lessonDurationSeconds(row.startSeconds, row.endSeconds);
    const view: LessonView = {
      id: row.id,
      position: row.position,
      title: row.title,
      url: row.url,
      description: row.description,
      startSeconds: row.startSeconds,
      endSeconds: row.endSeconds,
      durationSeconds,
      minutes: lessonMinutesFromSeconds(durationSeconds),
      watchedAt: row.watchedAt,
    };
    byCourse.set(row.courseId, [...(byCourse.get(row.courseId) ?? []), view]);
  }
  return byCourse;
}

/** Writes the missing completion time (once) and returns what is stored. */
async function healCompletion(db: Db, course: CourseRow, now: Date): Promise<Date> {
  const updated = await db
    .update(programCourses)
    .set({ completedAt: now })
    .where(and(eq(programCourses.id, course.id), sql`${programCourses.completedAt} is null`))
    .returning({ completedAt: programCourses.completedAt });
  if (updated[0]?.completedAt) return updated[0].completedAt;
  // Someone else completed it first: read their time.
  const [row] = await db
    .select({ completedAt: programCourses.completedAt })
    .from(programCourses)
    .where(eq(programCourses.id, course.id));
  return row?.completedAt ?? now;
}

export async function listPrograms(): Promise<ProgramSummary[]> {
  const details = await loadDetails(defaultDb);
  return details.map(({ courses: _courses, createdAt: _createdAt, ...summary }) => summary);
}

export async function getProgram(id: string): Promise<ProgramDetail> {
  requireId(id, "program");
  const [detail] = await loadDetails(defaultDb, eq(programs.id, id));
  if (!detail) throw new ServiceError("That program does not exist.", "not_found");
  return detail;
}

// ─── Writing programs ────────────────────────────────────────────────────────

export type ProgramTx = Tx;

/**
 * Inserts a program and its numbered courses inside the caller's transaction and returns their
 * ids in course order. The one insert path for ordinary and companion programs, so both number
 * courses the same way. `courses` must already be validated.
 */
export type DraftedCourseInput = {
  title: string;
  goal?: string | null;
  objectives?: string[] | null;
  hours?: number | null;
  whyHere?: string | null;
  plannedSourceIds?: string[];
  kind?: "core" | "capstone";
};

export async function insertProgramWithCourses(
  tx: Tx,
  program: {
    title: string;
    subject: string;
    depth: ProgramDepth;
    goal?: string | null;
    companion?: { site: string; url: string };
    /** Drafted programs only. */
    goalChecks?: string[];
    draftedFrom?: string;
  },
  courses: DraftedCourseInput[],
): Promise<{ programId: string; courseIds: string[] }> {
  const [row] = await tx
    .insert(programs)
    .values({
      title: program.title,
      subject: program.subject,
      depth: program.depth,
      goal: program.goal,
      companionSite: program.companion?.site,
      companionUrl: program.companion?.url,
      goalChecks: program.goalChecks,
      draftedFrom: program.draftedFrom,
    })
    .returning({ id: programs.id });
  if (!row) throw new Error("Insert into programs returned no row.");
  const inserted = await tx
    .insert(programCourses)
    .values(
      courses.map((course, index) => ({
        programId: row.id,
        position: index + 1,
        title: course.title,
        goal: course.goal,
        objectives: course.objectives,
        hours: course.hours,
        whyHere: course.whyHere,
        plannedSourceIds: course.plannedSourceIds ?? [],
        kind: course.kind ?? "core",
      })),
    )
    .returning({ id: programCourses.id, position: programCourses.position });
  const courseIds = inserted.sort((a, b) => a.position - b.position).map((c) => c.id);
  return { programId: row.id, courseIds };
}

export async function createProgram(input: {
  title: string;
  subject: string;
  depth: ProgramDepth;
  goal?: string;
  courses: { title: string; goal?: string }[];
}): Promise<{ programId: string }> {
  const parsed = parseOrServiceError(createInputSchema, input);
  const { programId } = await defaultDb.transaction((tx) =>
    insertProgramWithCourses(tx, parsed, parsed.courses),
  );
  return { programId };
}

export async function updateProgram(
  id: string,
  input: { title: string; subject: string; depth: ProgramDepth; goal?: string },
): Promise<void> {
  requireId(id, "program");
  const parsed = parseOrServiceError(programFieldsSchema, input);
  const updated = await defaultDb
    .update(programs)
    .set(parsed)
    .where(eq(programs.id, id))
    .returning({ id: programs.id });
  if (updated.length === 0) throw new ServiceError("That program does not exist.", "not_found");
}

/** The ids among `ids` whose library entry exists and is approved now, in the given order. */
async function approvedPlannedIds(ids: string[]): Promise<string[]> {
  const valid = ids.filter((id) => idSchema.safeParse(id).success);
  if (valid.length === 0) return [];
  const rows = await defaultDb
    .select({ id: librarySources.id })
    .from(librarySources)
    .where(and(inArray(librarySources.id, valid), eq(librarySources.status, "approved")));
  const approved = new Set(rows.map((r) => r.id));
  return valid.filter((id) => approved.has(id));
}

/** Serializes edits and starts of one program; not_found when the program is gone. */
async function lockProgram(tx: Tx, programId: string): Promise<void> {
  const locked = await tx.execute(sql`select id from programs where id = ${programId} for update`);
  if ((locked as unknown as { rows: unknown[] }).rows.length === 0) {
    throw new ServiceError("That program does not exist.", "not_found");
  }
}

const isStarted = (c: Pick<CourseRow, "topicId" | "completedAt">) =>
  c.topicId !== null || c.completedAt !== null;

/**
 * Replaces the planned tail: the courses after the started prefix. Entries with an `id` keep that
 * course (renamed and moved as needed), entries without one are new, and planned courses left out
 * are removed. An id must belong to a planned course of this program; started courses cannot be
 * edited, moved or removed. Positions are renumbered in two steps so the unique (program, position)
 * constraint never trips mid-update.
 */
export async function updatePlannedCourses(
  programId: string,
  planned: PlannedCourseInput[],
  /** Run inside the caller's transaction (replan accept) instead of opening one. */
  options: { tx?: Tx } = {},
): Promise<void> {
  requireId(programId, "program");
  const items = parseOrServiceError(
    z
      .array(
        courseInputSchema.extend({
          id: z.string().optional(),
          // Drafted fields: undefined leaves an existing course's value alone.
          objectives: z.array(z.string()).nullish(),
          hours: z.number().int().nullish(),
          whyHere: z.string().nullish(),
          plannedSourceIds: z.array(z.string()).optional(),
        }),
      )
      .max(MAX_COURSES, `Use at most ${MAX_COURSES} courses.`),
    planned,
  );

  const run = async (tx: Tx) => {
    await lockProgram(tx, programId);
    const [owner] = await tx
      .select({ companionUrl: programs.companionUrl })
      .from(programs)
      .where(eq(programs.id, programId));
    if (owner?.companionUrl) throw new ServiceError(COMPANION_NOT_EDITABLE);
    const courses = await tx
      .select()
      .from(programCourses)
      .where(eq(programCourses.programId, programId))
      .orderBy(asc(programCourses.position));

    const prefixLength = courses.findIndex((c) => !isStarted(c));
    const started = prefixLength === -1 ? courses : courses.slice(0, prefixLength);
    const plannedRows = prefixLength === -1 ? [] : courses.slice(prefixLength);
    const startedIds = new Set(started.map((c) => c.id));
    const plannedIds = new Set(plannedRows.map((c) => c.id));

    const seen = new Set<string>();
    for (const item of items) {
      if (item.id === undefined) continue;
      if (startedIds.has(item.id)) throw new ServiceError(CANNOT_EDIT_STARTED);
      if (!plannedIds.has(item.id) || seen.has(item.id)) {
        throw new ServiceError("That course does not exist.", "not_found");
      }
      seen.add(item.id);
    }
    if (started.length + items.length < 1) throw new ServiceError("Keep at least one course.");
    if (started.length + items.length > MAX_COURSES) {
      throw new ServiceError(`Use at most ${MAX_COURSES} courses.`);
    }

    const removed = plannedRows.filter((c) => !seen.has(c.id)).map((c) => c.id);
    if (removed.length > 0) {
      await tx.delete(programCourses).where(inArray(programCourses.id, removed));
    }
    // Step 1: park the kept courses on negative positions, out of everyone's way.
    for (const [index, item] of items.entries()) {
      if (item.id === undefined) continue;
      await tx
        .update(programCourses)
        .set({ position: -(index + 1) })
        .where(eq(programCourses.id, item.id));
    }
    // Step 2: final positions, titles and goals; new courses are inserted.
    for (const [index, item] of items.entries()) {
      const position = started.length + index + 1;
      if (item.id === undefined) {
        await tx.insert(programCourses).values({
          programId,
          position,
          title: item.title,
          goal: item.goal,
          objectives: item.objectives ?? null,
          hours: item.hours ?? null,
          whyHere: item.whyHere ?? null,
          plannedSourceIds: item.plannedSourceIds ?? [],
        });
      } else {
        await tx
          .update(programCourses)
          .set({
            position,
            title: item.title,
            goal: item.goal,
            ...(item.objectives !== undefined ? { objectives: item.objectives } : {}),
            ...(item.hours !== undefined ? { hours: item.hours } : {}),
            ...(item.whyHere !== undefined ? { whyHere: item.whyHere } : {}),
            ...(item.plannedSourceIds !== undefined
              ? { plannedSourceIds: item.plannedSourceIds }
              : {}),
          })
          .where(eq(programCourses.id, item.id));
      }
    }
    await tx.update(programs).set({ updatedAt: new Date() }).where(eq(programs.id, programId));
  };
  if (options.tx) await run(options.tx);
  else await defaultDb.transaction(run);
}

export type PlannedCourseInput = {
  id?: string;
  title: string;
  goal?: string | null;
  objectives?: string[] | null;
  hours?: number | null;
  whyHere?: string | null;
  plannedSourceIds?: string[];
};

/** Deletes the program and its courses. The topics of started courses are kept. */
export async function deleteProgram(id: string): Promise<void> {
  requireId(id, "program");
  const deleted = await defaultDb
    .delete(programs)
    .where(eq(programs.id, id))
    .returning({ id: programs.id });
  if (deleted.length === 0) throw new ServiceError("That program does not exist.", "not_found");
}

// ─── Starting a course ───────────────────────────────────────────────────────

/**
 * Starts a ready course from approved library sources: checks the gate and the sources, creates
 * the topic, links it with a conditional update (so two simultaneous starts leave exactly one
 * topic), then adds the sources through the normal ingest path. If a source fails to queue the
 * course stays started and `CourseStartedPartiallyError` (with its `topicId`) says so.
 */
export async function startCourse(
  courseId: string,
  input: { librarySourceIds?: string[] },
): Promise<{ topicId: string }> {
  requireId(courseId, "course");
  const [row] = await defaultDb
    .select({ programId: programCourses.programId })
    .from(programCourses)
    .where(eq(programCourses.id, courseId));
  if (!row) throw new ServiceError("That course does not exist.", "not_found");

  const [detail] = await loadDetails(defaultDb, eq(programs.id, row.programId));
  const course = detail?.courses.find((c) => c.id === courseId);
  if (!detail || !course) throw new ServiceError("That course does not exist.", "not_found");
  if (course.state === "locked")
    throw new ServiceError(course.reasons[0] ?? "This course is locked.");
  if (course.state !== "ready") throw new ServiceError(ALREADY_STARTED);

  const ids = [...new Set(input.librarySourceIds ?? [])];
  // No pick at all: a drafted course falls back to its planned sources that are approved now.
  if (ids.length === 0 && course.plannedSourceIds?.length) {
    const planned = await approvedPlannedIds(course.plannedSourceIds);
    ids.push(...planned);
  }
  // A companion section starts from its course outline, so library picks are optional extras.
  if (ids.length === 0 && !detail.companion) throw new ServiceError("Pick at least one source.");
  ids.forEach((id) => requireId(id, "library source"));
  // Every pick must be approved before anything is created.
  await approvedEntries(ids);

  const topic = await createTopic({
    title: course.title,
    depth: topicDepthFor(detail.depth),
    goal: course.goal ?? undefined,
  });
  // The same program row lock as `updatePlannedCourses`, so an edit and a start cannot
  // interleave and break the started prefix. The conditional update still decides a start race.
  const outcome = await defaultDb.transaction(async (tx) => {
    await lockProgram(tx, row.programId);
    const linked = await tx
      .update(programCourses)
      .set({ topicId: topic.id })
      .where(and(eq(programCourses.id, courseId), sql`${programCourses.topicId} is null`))
      .returning({ id: programCourses.id });
    if (linked.length > 0) return "linked" as const;
    const [still] = await tx
      .select({ id: programCourses.id })
      .from(programCourses)
      .where(eq(programCourses.id, courseId));
    return still ? ("started" as const) : ("removed" as const);
  });
  if (outcome !== "linked") {
    // Someone else started this course, or an edit removed it, between the check and the link.
    await deleteTopic(topic.id).catch((error) => {
      console.error("[programs] could not remove the losing topic:", error);
    });
    throw outcome === "started"
      ? new ServiceError(ALREADY_STARTED)
      : new ServiceError("That course does not exist.", "not_found");
  }

  try {
    if (detail.companion) await addOutlineSource(detail, course, topic.id);
    if (ids.length > 0) await addLibrarySourcesToTopic(topic.id, ids);
  } catch (error) {
    const reason =
      error instanceof ServiceError ? error.message : "Something went wrong queueing it.";
    throw new CourseStartedPartiallyError(
      `The course started, but a source could not be added. ${reason} Open the topic to add it again.`,
      topic.id,
    );
  }
  return { topicId: topic.id };
}

/** The section's lesson titles and descriptions as the one source a companion course starts with. */
async function addOutlineSource(
  detail: ProgramDetail,
  course: CourseView,
  topicId: string,
): Promise<void> {
  const companion = detail.companion;
  if (!companion) return;
  const text = buildOutlineMarkdown({
    courseTitle: detail.title,
    instructor: instructorFromGoal(detail.goal),
    courseUrl: companion.url,
    sectionTitle: course.title,
    sectionPosition: course.position,
    sectionCount: detail.courseCount,
    lessons: (course.lessons ?? []).map((l) => ({
      title: l.title,
      description: l.description,
      minutes: l.minutes,
    })),
  });
  await addPasteSource(
    topicId,
    { title: `Course outline: ${course.title}`.slice(0, PASTE_TITLE_MAX), text },
    { meta: { companion: { programId: detail.id, courseId: course.id, kind: "outline" } } },
  );
  await defaultDb.update(programs).set({ updatedAt: new Date() }).where(eq(programs.id, detail.id));
}

// ─── Course context for other pages ──────────────────────────────────────────

export type CourseContext = {
  programId: string;
  programTitle: string;
  courseId: string;
  position: number;
  courseCount: number;
  completed: boolean;
  /** True for a section of a companion program (named "Section n", not "Course n"). */
  companion: boolean;
  next: { id: string; position: number; title: string; state: CourseState } | null;
};

/** Where a topic sits in its program, or null when it is not a course. */
export async function getCourseContextForTopic(topicId: string): Promise<CourseContext | null> {
  if (!idSchema.safeParse(topicId).success) return null;
  const [row] = await defaultDb
    .select({ programId: programCourses.programId, courseId: programCourses.id })
    .from(programCourses)
    .where(eq(programCourses.topicId, topicId));
  if (!row) return null;
  const [detail] = await loadDetails(defaultDb, eq(programs.id, row.programId));
  const course = detail?.courses.find((c) => c.id === row.courseId);
  if (!detail || !course) return null;
  const next = detail.courses.find((c) => c.position === course.position + 1) ?? null;
  return {
    programId: detail.id,
    programTitle: detail.title,
    courseId: course.id,
    position: course.position,
    courseCount: detail.courseCount,
    completed: course.state === "completed",
    companion: Boolean(detail.companion),
    next: next
      ? { id: next.id, position: next.position, title: next.title, state: next.state }
      : null,
  };
}

export type StartableCourse = {
  programId: string;
  programTitle: string;
  courseId: string;
  position: number;
  courseCount: number;
  title: string;
  /** A section of a companion program: it starts with no library pick. */
  companion?: boolean;
};

const startableIn = (details: ProgramDetail[]): StartableCourse[] =>
  details.flatMap((program) =>
    program.courses
      // A course whose project already exists is being done as a project, so Today does not offer
      // to start its reading (the program page still can).
      .filter((c) => c.state === "ready" && (c.project?.state ?? "no-brief") === "no-brief")
      .map((c) => ({
        programId: program.id,
        programTitle: program.title,
        courseId: c.id,
        position: c.position,
        courseCount: program.courseCount,
        title: c.title,
        ...(program.companion ? { companion: true } : {}),
      })),
  );

/** Courses that are ready to start (unlocked, no topic yet), one per program at most. */
export async function listStartableCourses(): Promise<StartableCourse[]> {
  return startableIn(await loadDetails(defaultDb));
}

/**
 * What the Today page needs from programs, from one read: the startable courses and, for every
 * topic that is a course, where it sits in its program.
 */
export async function getProgramsForToday(): Promise<{
  startableCourses: StartableCourse[];
  courseTopics: Map<string, { title: string; position: number; count: number }>;
  /** Companion programs with a lesson still to watch, most recently touched first. */
  companions: PlanCompanion[];
}> {
  const details = await loadDetails(defaultDb);
  const courseTopics = new Map<string, { title: string; position: number; count: number }>();
  for (const program of details) {
    for (const course of program.courses) {
      if (course.topicId) {
        courseTopics.set(course.topicId, {
          title: program.title,
          position: course.position,
          count: program.courseCount,
        });
      }
    }
  }
  const companions = details
    .filter((p) => p.companion?.nextLesson)
    .map((p) => ({
      programId: p.id,
      programTitle: p.title,
      nextLesson: p.companion?.nextLesson ?? null,
      lastActiveAt: p.companion?.lastActiveAt ?? p.createdAt,
    }))
    .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());
  return { startableCourses: startableIn(details), courseTopics, companions };
}

// ─── Completion ──────────────────────────────────────────────────────────────

/**
 * Records a course as completed once it is finished (idempotent: returns true only the first time
 * it writes `completed_at`). A course of an ordinary program is finished when its topic's latest
 * path has modules that are all mastered AND its project has a Met review; a course with no
 * topic is finished by the Met review alone. A companion section has no project and is finished
 * by mastery alone. Call inside the transaction that wrote the mastery or the review.
 */
export async function syncCourseCompletionForCourse(
  tx: Db | Tx,
  courseId: string,
  now: Date,
): Promise<boolean> {
  const [course] = await tx
    .select({
      id: programCourses.id,
      topicId: programCourses.topicId,
      completedAt: programCourses.completedAt,
      companionUrl: programs.companionUrl,
    })
    .from(programCourses)
    .innerJoin(programs, eq(programs.id, programCourses.programId))
    .where(eq(programCourses.id, courseId));
  if (!course || course.completedAt) return false;

  let masteredAll = false;
  if (course.topicId) {
    const result = await tx.execute(sql`
      select count(*)::int as module_count, count(m.mastered_at)::int as mastered_count
      from path_modules m
      where m.path_id = (
        select id from learning_paths where topic_id = ${course.topicId} order by version desc limit 1
      )
    `);
    const [counts] = (
      result as unknown as { rows: { module_count: number; mastered_count: number }[] }
    ).rows;
    masteredAll =
      !!counts && counts.module_count > 0 && counts.mastered_count === counts.module_count;
  }

  if (course.companionUrl !== null) {
    if (!masteredAll) return false;
  } else {
    const [project] = await tx
      .select({ metAt: courseProjects.metAt })
      .from(courseProjects)
      .where(eq(courseProjects.courseId, courseId));
    const readingDone = course.topicId === null || masteredAll;
    if (!project?.metAt || !readingDone) return false;
  }
  const updated = await tx
    .update(programCourses)
    .set({ completedAt: now })
    .where(and(eq(programCourses.id, course.id), sql`${programCourses.completedAt} is null`))
    .returning({ id: programCourses.id });
  return updated.length > 0;
}

/** Same rule, found from the course's topic (called where a module is mastered). */
export async function syncCourseCompletion(
  tx: Db | Tx,
  topicId: string,
  now: Date,
): Promise<boolean> {
  const [course] = await tx
    .select({ id: programCourses.id })
    .from(programCourses)
    .where(eq(programCourses.topicId, topicId));
  return course ? syncCourseCompletionForCourse(tx, course.id, now) : false;
}
