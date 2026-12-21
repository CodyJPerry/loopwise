// Service layer: companion programs. A companion program follows an online course: its sections
// are the program's courses and its lessons come from the course's PUBLIC outline (titles,
// descriptions, timings). Nothing here reads a paid page, fetches a transcript or calls a model.
//
// Rules this file keeps:
// - One program per course URL (`programs.companion_url`, unique). Creating it again returns the
//   existing program and changes nothing; the Learn add box looks it up before it fetches.
// - The outline is validated again here, never trusted from the caller.
// - Watched marks are the owner's own and can be cleared; they only gate a section that has not
//   started (lib/course-state.ts), so clearing one never takes a started section away.
import { eq, sql } from "drizzle-orm";
import { JSDOM, VirtualConsole } from "jsdom";
import { adapterForUrl, OutlineParseError, type CourseOutline } from "course-sites";
import { z } from "zod";
import { companionGoal } from "@/lib/companion";
import {
  GOAL_MAX_LENGTH,
  MAX_COURSES,
  PROGRAM_DEPTHS,
  TITLE_MAX_LENGTH,
  type ProgramDepth,
} from "@/lib/course-state";
import { SUBJECT_MAX_LENGTH, normalizeSubject } from "@/lib/subjects";
import { db } from "@/server/db/client";
import { programCourses, programLessons, programs } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { fetchHtml, type FetchedPage, type FetchOptions } from "@/server/ingest/url";
import { insertProgramWithCourses } from "@/server/services/programs";

export type CompanionResult = {
  programId: string;
  /** False when the program for this course already existed and nothing changed. */
  created: boolean;
};

const MAX_LESSONS = 300;
const DESCRIPTION_MAX = 2000;
const DEFAULT_DEPTH: ProgramDepth = "working";
const DEFAULT_SUBJECT = "general";
const UNREADABLE = "Loopwise could not read this course outline.";
const UNSUPPORTED = "Loopwise cannot follow courses on that site yet.";

const idSchema = z.uuid();
const requireId = (id: string, what: string): string => {
  if (!idSchema.safeParse(id).success) {
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
  }
  return id;
};

// ─── Validation ──────────────────────────────────────────────────────────────

const seconds = z.number().int().min(0).max(10_000_000).optional();
const text = (max: number) => z.string().trim().min(1).max(max);

const outlineSchema = z.object({
  site: z.literal("master-dev"),
  courseUrl: z.string().max(2048),
  title: text(TITLE_MAX_LENGTH),
  instructor: text(TITLE_MAX_LENGTH).optional(),
  subjectHint: z.string().max(200).optional(),
  totalSeconds: seconds,
  sections: z
    .array(
      z.object({
        title: text(TITLE_MAX_LENGTH),
        durationSeconds: seconds,
        lessons: z
          .array(
            z.object({
              title: text(TITLE_MAX_LENGTH),
              url: z.string().max(2048),
              startSeconds: seconds,
              endSeconds: seconds,
              description: z.string().trim().max(DESCRIPTION_MAX).optional(),
            }),
          )
          .min(1),
      }),
    )
    .min(1)
    .max(MAX_COURSES),
});

/** The outline as the program will store it, or a ServiceError that says what is wrong. */
function validateOutline(input: CourseOutline): CourseOutline {
  const parsed = outlineSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError(UNREADABLE);
  const outline = parsed.data as CourseOutline;

  const adapter = adapterForUrl(outline.courseUrl);
  if (!adapter || adapter.site !== outline.site) throw new ServiceError(UNSUPPORTED);
  if (adapter.matchCourseUrl(outline.courseUrl)?.courseUrl !== outline.courseUrl) {
    throw new ServiceError(UNREADABLE);
  }

  const lessonCount = outline.sections.reduce((n, s) => n + s.lessons.length, 0);
  if (lessonCount > MAX_LESSONS) throw new ServiceError(`Use at most ${MAX_LESSONS} lessons.`);
  const lessonPath = new RegExp(`^${escapeRegExp(outline.courseUrl)}[a-z0-9][a-z0-9-]*/$`, "i");
  const seen = new Set<string>();
  for (const lesson of outline.sections.flatMap((s) => s.lessons)) {
    // Lesson links must stay under the course; anything else would send the owner elsewhere.
    if (!lessonPath.test(lesson.url) || seen.has(lesson.url)) throw new ServiceError(UNREADABLE);
    seen.add(lesson.url);
  }
  return outline;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function pickSubject(given: string | undefined, hint: string | undefined): string {
  const fromGiven = normalizeSubject(given ?? "");
  if (fromGiven.length > SUBJECT_MAX_LENGTH) {
    throw new ServiceError(`Keep the subject under ${SUBJECT_MAX_LENGTH} characters.`);
  }
  if (fromGiven) return fromGiven;
  return normalizeSubject(hint ?? "").slice(0, SUBJECT_MAX_LENGTH) || DEFAULT_SUBJECT;
}

function pickDepth(depth: ProgramDepth | undefined): ProgramDepth {
  if (depth === undefined) return DEFAULT_DEPTH;
  if (!PROGRAM_DEPTHS.includes(depth)) {
    throw new ServiceError("Pick a depth: overview, working or deep.");
  }
  return depth;
}

// ─── Creating ────────────────────────────────────────────────────────────────

async function findProgramByCourseUrl(courseUrl: string): Promise<string | null> {
  const [row] = await db
    .select({ id: programs.id })
    .from(programs)
    .where(eq(programs.companionUrl, courseUrl));
  return row?.id ?? null;
}

const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === "23505" ||
  (error as { cause?: { code?: unknown } } | null)?.cause?.code === "23505";

/**
 * Creates the program, its courses (one per section) and its lessons from a parsed outline in one
 * transaction, or returns the existing program for the same course URL untouched.
 */
export async function createCompanionProgram(input: {
  outline: CourseOutline;
  /** Defaults to the outline's subject hint, then "general". */
  subject?: string;
  /** Defaults to "working". */
  depth?: ProgramDepth;
}): Promise<CompanionResult> {
  const outline = validateOutline(input.outline);
  const existing = await findProgramByCourseUrl(outline.courseUrl);
  if (existing) return { programId: existing, created: false };

  const subject = pickSubject(input.subject, outline.subjectHint);
  const depth = pickDepth(input.depth);
  try {
    const programId = await db.transaction(async (tx) => {
      const { programId, courseIds } = await insertProgramWithCourses(
        tx,
        {
          title: outline.title,
          subject,
          depth,
          goal: companionGoal(outline.title, outline.instructor).slice(0, GOAL_MAX_LENGTH),
          companion: { site: outline.site, url: outline.courseUrl },
        },
        outline.sections.map((section) => ({
          title: section.title,
          goal: `Covers: ${section.lessons.map((l) => l.title).join(", ")}`.slice(
            0,
            GOAL_MAX_LENGTH,
          ),
        })),
      );
      await tx.insert(programLessons).values(
        outline.sections.flatMap((section, s) =>
          section.lessons.map((lesson, l) => ({
            courseId: courseIds[s]!,
            position: l + 1,
            title: lesson.title,
            url: lesson.url,
            description: lesson.description || null,
            startSeconds: lesson.startSeconds ?? null,
            endSeconds: lesson.endSeconds ?? null,
          })),
        ),
      );
      return programId;
    });
    return { programId, created: true };
  } catch (error) {
    // Lost a race with another Build of the same course: the winner's program is the answer.
    if (isUniqueViolation(error)) {
      const winner = await findProgramByCourseUrl(outline.courseUrl);
      if (winner) return { programId: winner, created: false };
    }
    throw error;
  }
}

export type CompanionDeps = {
  /** Tests stub the page fetch; production uses the guarded fetcher (netguard, size and time caps). */
  fetchPage?: (url: string, options?: FetchOptions) => Promise<FetchedPage>;
};

function parseDocument(page: FetchedPage): Document {
  const dom = new JSDOM(page.html, { url: page.finalUrl, virtualConsole: new VirtualConsole() });
  return dom.window.document;
}

/**
 * The Learn add box path: finds the program by course URL (no fetch when it exists), else fetches
 * the public course page once, parses the outline and creates the program.
 */
export async function startCompanionFromUrl(
  input: { url: string; subject?: string; depth?: ProgramDepth },
  deps: CompanionDeps = {},
): Promise<CompanionResult> {
  const adapter = adapterForUrl(input.url);
  const courseUrl = adapter?.matchCourseUrl(input.url)?.courseUrl;
  if (!adapter || !courseUrl) throw new ServiceError(UNSUPPORTED);

  const existing = await findProgramByCourseUrl(courseUrl);
  if (existing) return { programId: existing, created: false };

  const page = await (deps.fetchPage ?? fetchHtml)(courseUrl);
  let outline: CourseOutline;
  try {
    // The page may have redirected; it must still be this course, or its links would be wrong.
    if (adapter.matchCourseUrl(page.finalUrl)?.courseUrl !== courseUrl) {
      throw new OutlineParseError("redirected away from the course");
    }
    outline = adapter.parseOutline(parseDocument(page), page.finalUrl);
  } catch (error) {
    if (error instanceof OutlineParseError) throw new ServiceError(UNREADABLE);
    throw error;
  }
  return createCompanionProgram({ outline, subject: input.subject, depth: input.depth });
}

// ─── Watched marks ───────────────────────────────────────────────────────────

/** Keeps the first watched time when a lesson is marked twice; clearing sets it back to null. */
const watchedValue = (watched: boolean) => (watched ? sql`coalesce(watched_at, now())` : null);

async function touchProgram(programId: string): Promise<void> {
  await db.update(programs).set({ updatedAt: new Date() }).where(eq(programs.id, programId));
}

/** Sets or clears one lesson's watched mark. Returns the program id for revalidation. */
export async function setLessonWatched(
  lessonId: string,
  watched: boolean,
): Promise<{ programId: string }> {
  requireId(lessonId, "lesson");
  const [lesson] = await db
    .select({ programId: programCourses.programId })
    .from(programLessons)
    .innerJoin(programCourses, eq(programCourses.id, programLessons.courseId))
    .where(eq(programLessons.id, lessonId));
  if (!lesson) throw new ServiceError("That lesson does not exist.", "not_found");
  await db
    .update(programLessons)
    .set({ watchedAt: watchedValue(watched) })
    .where(eq(programLessons.id, lessonId));
  await touchProgram(lesson.programId);
  return { programId: lesson.programId };
}

/** Sets or clears every lesson's watched mark in one section. */
export async function setSectionWatched(
  courseId: string,
  watched: boolean,
): Promise<{ programId: string }> {
  requireId(courseId, "section");
  const [course] = await db
    .select({ programId: programCourses.programId, companionUrl: programs.companionUrl })
    .from(programCourses)
    .innerJoin(programs, eq(programs.id, programCourses.programId))
    .where(eq(programCourses.id, courseId));
  if (!course) throw new ServiceError("That section does not exist.", "not_found");
  if (!course.companionUrl) throw new ServiceError("That section has no lessons to mark.");
  await db
    .update(programLessons)
    .set({ watchedAt: watchedValue(watched) })
    .where(eq(programLessons.courseId, courseId));
  await touchProgram(course.programId);
  return { programId: course.programId };
}
