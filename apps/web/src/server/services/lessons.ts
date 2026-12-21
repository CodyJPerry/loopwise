// Service layer: lessons and the reading gate.
//
// Each module has an ordered list of Claude-written lessons the learner reads before any testing.
// Generation is lazy and queued (`generate-lessons`, one call per module), like the study guide;
// this file only claims the work, reads state and records reads. A module's quiz, practice and
// assessment stay closed until every lesson is read (`requireLessonsRead`, decided by the pure
// `decideReadingGate`); a mastered module is exempt, and the study guide and review are never gated.
//
// Sections are returned as markdown. The page renders them to safe HTML on the server.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { lessonMinutes } from "@/lib/lesson-minutes";
import { decideReadingGate, type ReadingGate } from "@/lib/reading-gate";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  concepts,
  lessonReads,
  lessons,
  moduleConcepts,
  moduleLessons,
  pathModules,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { enqueueLessonsGeneration } from "@/server/jobs/generation-jobs";
import { citationLookup, type Citation } from "./generation";
import { requireModuleUnlocked } from "./module-progress";

// ─── Types ───────────────────────────────────────────────────────────────────

export type LessonsStatus = "none" | "generating" | "ready" | "failed";

export type LessonSummary = {
  id: string;
  position: number;
  title: string;
  minutes: number;
  read: boolean;
  conceptNames: string[];
};

export type LessonsState = {
  moduleId: string;
  status: LessonsStatus;
  error: string | null;
  lessons: LessonSummary[];
  gate: ReadingGate;
};

export type LessonView = LessonSummary & {
  objectives: string[];
  sections: {
    heading: string;
    /** Markdown, rendered to safe HTML by the page. */
    markdown: string;
    citations: Citation[];
    beyondSource: boolean;
  }[];
  clearOn: string[];
  count: number;
  prev: { position: number; title: string } | null;
  next: { position: number; title: string } | null;
};

/** What `lessons.payload` holds: the validated lesson with anchors translated to chunk uuids. */
export type LessonPayload = {
  concept_slugs: string[];
  objectives: string[];
  estimated_minutes: number;
  sections: {
    heading: string;
    body_markdown: string;
    /** Chunk uuids. */
    anchors: string[];
    beyond_source: boolean;
  }[];
  clear_on: string[];
};

export type LessonsDeps = {
  db: Db;
  /** Queues the `generate-lessons` job for the module. */
  enqueue: (moduleId: string) => Promise<unknown>;
};

const defaultDeps = (): LessonsDeps => ({ db: defaultDb, enqueue: enqueueLessonsGeneration });

const NOT_REACHABLE =
  "The background worker is not reachable. Check that the app is running with pnpm dev.";

// ─── Lookups ─────────────────────────────────────────────────────────────────

function requireUuid(id: string, what: string): void {
  if (!z.uuid().safeParse(id).success) {
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
  }
}

async function loadModule(db: Db, moduleId: string): Promise<{ masteredAt: Date | null }> {
  requireUuid(moduleId, "module");
  const [row] = await db
    .select({ masteredAt: pathModules.masteredAt })
    .from(pathModules)
    .where(eq(pathModules.id, moduleId));
  if (!row) throw new ServiceError("That module does not exist.", "not_found");
  return row;
}

async function loadState(db: Db, moduleId: string): Promise<LessonsState> {
  const mod = await loadModule(db, moduleId);
  const [row] = await db.select().from(moduleLessons).where(eq(moduleLessons.moduleId, moduleId));
  const rows = await db
    .select({
      id: lessons.id,
      position: lessons.position,
      title: lessons.title,
      payload: lessons.payload,
      readAt: lessonReads.readAt,
    })
    .from(lessons)
    .leftJoin(lessonReads, eq(lessonReads.lessonId, lessons.id))
    .where(eq(lessons.moduleId, moduleId))
    .orderBy(asc(lessons.position));

  const slugs = [
    ...new Set(rows.flatMap((r) => (r.payload as unknown as LessonPayload).concept_slugs ?? [])),
  ];
  const nameOf = new Map<string, string>();
  if (slugs.length > 0) {
    const names = await db
      .select({ slug: concepts.slug, name: concepts.name })
      .from(moduleConcepts)
      .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
      .where(and(eq(moduleConcepts.moduleId, moduleId), inArray(concepts.slug, slugs)));
    for (const n of names) nameOf.set(n.slug, n.name);
  }

  const summaries: LessonSummary[] = rows.map((r) => {
    const payload = r.payload as unknown as LessonPayload;
    return {
      id: r.id,
      position: r.position,
      title: r.title,
      minutes: lessonMinutes(payload),
      read: r.readAt !== null,
      conceptNames: (payload.concept_slugs ?? []).map((slug) => nameOf.get(slug) ?? slug),
    };
  });
  const status: LessonsStatus = row?.status ?? "none";
  return {
    moduleId,
    status,
    error: row?.status === "failed" ? row.error : null,
    lessons: status === "ready" ? summaries : [],
    gate: decideReadingGate({
      moduleMastered: mod.masteredAt !== null,
      status,
      lessonCount: summaries.length,
      readCount: summaries.filter((l) => l.read).length,
    }),
  };
}

// ─── Reading state ───────────────────────────────────────────────────────────

/** The module's lessons with read marks and the gate. Summaries only, no lesson text. */
export async function getLessons(moduleId: string, db: Db = defaultDb): Promise<LessonsState> {
  return loadState(db, moduleId);
}

/** Just the gate, for callers that do not need the list. */
export async function getReadingGate(moduleId: string, db: Db = defaultDb): Promise<ReadingGate> {
  return (await loadState(db, moduleId)).gate;
}

/**
 * Refuses a module whose lessons are not all read, with the gate's reason. Call it beside
 * `requireModuleUnlocked` before the quiz, practice sets, code runs and the assessment. A mastered
 * module is exempt. Not called by the study guide or review.
 */
export async function requireLessonsRead(moduleId: string, db: Db = defaultDb): Promise<void> {
  const { gate } = await loadState(db, moduleId);
  if (!gate.open) throw new ServiceError(gate.reasons[0] ?? "Read the lessons first.", "conflict");
}

// ─── Generation requests ─────────────────────────────────────────────────────

/** Marks a claimed row failed and says so when the job could not be queued. */
async function failEnqueue(db: Db, moduleId: string, error: unknown): Promise<never> {
  console.error("[lessons] could not enqueue generate-lessons:", error);
  await db
    .update(moduleLessons)
    .set({ status: "failed", error: NOT_REACHABLE })
    .where(and(eq(moduleLessons.moduleId, moduleId), eq(moduleLessons.status, "generating")));
  throw new ServiceError(
    `The background worker is not reachable, so the lessons could not be queued. Check that the app is running with pnpm dev.`,
    "unavailable",
  );
}

/**
 * Queues the module's lessons unless they are ready or already generating, so every module page
 * view can call it and the job is queued once. A failed row is not retried here (the learner
 * presses retry); a locked module is refused.
 */
export async function ensureLessons(
  moduleId: string,
  deps: LessonsDeps = defaultDeps(),
): Promise<LessonsState> {
  const { db } = deps;
  await loadModule(db, moduleId);
  await requireModuleUnlocked(moduleId, db);

  // Claim atomically: only the insert that creates the row queues the job.
  const claimed = await db
    .insert(moduleLessons)
    .values({ moduleId, status: "generating", error: null })
    .onConflictDoNothing()
    .returning({ moduleId: moduleLessons.moduleId });
  if (claimed.length > 0) {
    try {
      await deps.enqueue(moduleId);
    } catch (error) {
      await failEnqueue(db, moduleId, error);
    }
  }
  return loadState(db, moduleId);
}

/** Starts generation again, only from a failed state. */
export async function retryLessons(
  moduleId: string,
  deps: LessonsDeps = defaultDeps(),
): Promise<LessonsState> {
  const { db } = deps;
  await loadModule(db, moduleId);
  await requireModuleUnlocked(moduleId, db);

  const claimed = await db
    .update(moduleLessons)
    .set({ status: "generating", error: null })
    .where(and(eq(moduleLessons.moduleId, moduleId), eq(moduleLessons.status, "failed")))
    .returning({ moduleId: moduleLessons.moduleId });
  if (claimed.length === 0) {
    throw new ServiceError(
      "Lessons can only be tried again after they could not be written.",
      "conflict",
    );
  }
  try {
    await deps.enqueue(moduleId);
  } catch (error) {
    await failEnqueue(db, moduleId, error);
  }
  return loadState(db, moduleId);
}

// ─── One lesson ──────────────────────────────────────────────────────────────

/** A lesson by its 1-based position, with citations resolved for the reader. */
export async function getLesson(
  moduleId: string,
  position: number,
  db: Db = defaultDb,
): Promise<LessonView> {
  await loadModule(db, moduleId);
  await requireModuleUnlocked(moduleId, db);
  const state = await loadState(db, moduleId);
  const index = state.lessons.findIndex((l) => l.position === position);
  const summary = state.lessons[index];
  if (!summary) throw new ServiceError("That lesson does not exist.", "not_found");

  const [row] = await db.select().from(lessons).where(eq(lessons.id, summary.id));
  if (!row) throw new ServiceError("That lesson does not exist.", "not_found");
  const payload = row.payload as unknown as LessonPayload;

  const lookup = await citationLookup(
    db,
    payload.sections.flatMap((s) => s.anchors),
  );
  const toCitation = (chunkId: string): Citation | null => {
    const found = lookup.get(chunkId);
    return found ? { chunkId, ...found } : null;
  };
  const neighbour = (l: LessonSummary | undefined) =>
    l ? { position: l.position, title: l.title } : null;

  return {
    ...summary,
    objectives: payload.objectives,
    sections: payload.sections.map((s) => ({
      heading: s.heading,
      markdown: s.body_markdown,
      citations: s.anchors.map(toCitation).filter((c): c is Citation => c !== null),
      beyondSource: s.beyond_source,
    })),
    clearOn: payload.clear_on,
    count: state.lessons.length,
    prev: neighbour(state.lessons[index - 1]),
    next: neighbour(state.lessons[index + 1]),
  };
}

/**
 * Records a lesson as read. Idempotent: the first read time is kept. Returns the next lesson's
 * position (null after the last one) and whether every lesson in the module is now read.
 */
export async function markLessonRead(
  lessonId: string,
  deps: { db?: Db; clock?: () => Date } = {},
): Promise<{ next: number | null; allRead: boolean }> {
  const db = deps.db ?? defaultDb;
  const now = (deps.clock ?? (() => new Date()))();
  requireUuid(lessonId, "lesson");
  const [lesson] = await db
    .select({ moduleId: lessons.moduleId, position: lessons.position })
    .from(lessons)
    .where(eq(lessons.id, lessonId));
  if (!lesson) throw new ServiceError("That lesson does not exist.", "not_found");
  await requireModuleUnlocked(lesson.moduleId, db);

  await db
    .insert(lessonReads)
    .values({ lessonId, readAt: now })
    .onConflictDoNothing({ target: lessonReads.lessonId });

  const [counts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      read: sql<number>`count(${lessonReads.lessonId})::int`,
      following: sql<
        number | null
      >`min(${lessons.position}) filter (where ${lessons.position} > ${lesson.position})`,
    })
    .from(lessons)
    .leftJoin(lessonReads, eq(lessonReads.lessonId, lessons.id))
    .where(eq(lessons.moduleId, lesson.moduleId));
  return {
    next: counts?.following ?? null,
    allRead: counts !== undefined && counts.total > 0 && counts.read === counts.total,
  };
}
