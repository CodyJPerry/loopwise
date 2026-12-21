// Companion programs against real Postgres: creating from an outline, the add box path with a
// stubbed page fetch, watched marks, and the gate as the program page reads it. No network, no
// model calls, no job queue (stubbed). Every program carries a per-run slug, so assertions only
// touch this run's rows; everything is deleted through deleteProgram. Skipped when Postgres is down.
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));

import type { CourseOutline } from "course-sites";
import { db, pool } from "@/server/db/client";
import { programCourses, programLessons, programs } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import {
  createCompanionProgram,
  setLessonWatched,
  setSectionWatched,
  startCompanionFromUrl,
} from "@/server/services/companion";
import {
  deleteProgram,
  getProgram,
  listPrograms,
  listStartableCourses,
  updatePlannedCourses,
} from "@/server/services/programs";
import { FIXTURE_COUNTS, syntheticHtml, syntheticOutline } from "./helpers/companion";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[companion-service.test] Postgres is not reachable; skipping integration tests.");
}

const run = crypto.randomUUID().slice(0, 8);
let counter = 0;
const programIds: string[] = [];
/** A fresh course slug, so each test owns one program. */
const nextSlug = () => `be-${run}-${(counter += 1)}`;

async function refusal(promise: Promise<unknown>): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

async function newCompanion(over: Partial<Parameters<typeof createCompanionProgram>[0]> = {}) {
  const outline = syntheticOutline(nextSlug());
  const result = await createCompanionProgram({ outline, ...over });
  programIds.push(result.programId);
  return { outline, ...result, program: await getProgram(result.programId) };
}

describe.skipIf(!dbUp)("companion programs", () => {
  beforeEach(() => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    for (const id of programIds) await deleteProgram(id).catch(() => undefined);
    const left = await db
      .select({ id: programs.id })
      .from(programs)
      .where(inArray(programs.id, programIds));
    expect(left).toEqual([]);
    await pool.end();
  });

  describe("createCompanionProgram", () => {
    it("creates one program with a course per section and a lesson per outline lesson", async () => {
      const { program, created, outline } = await newCompanion();
      expect(created).toBe(true);
      expect(program).toMatchObject({
        title: outline.title,
        subject: "widgets",
        depth: "working",
        courseCount: FIXTURE_COUNTS.sections,
        goal: `Solidify ${outline.title} by Pat Example`,
        companion: {
          url: outline.courseUrl,
          site: "master-dev",
          lessonCount: FIXTURE_COUNTS.lessons,
          watchedCount: 0,
        },
      });
      expect(program.courses.map((c) => c.title)).toEqual([
        "First Steps",
        "Widgets in Practice",
        "Wrapping Up",
      ]);
      expect(program.courses.map((c) => c.lessons?.length)).toEqual([...FIXTURE_COUNTS.perSection]);
      expect(program.courses[0]!.goal).toBe("Covers: Hello Widgets, Making a Widget");
    });

    it("stores the lesson links, timings, descriptions and a reserved transcript state", async () => {
      const { program, outline } = await newCompanion();
      const first = program.courses[0]!.lessons![0]!;
      expect(first).toMatchObject({
        position: 1,
        title: "Hello Widgets",
        url: `${outline.courseUrl}hello-widgets/`,
        description: "Pat introduces what a widget is and why it matters.",
        startSeconds: 0,
        endSeconds: 299,
        durationSeconds: 300,
        minutes: 5,
        watchedAt: null,
      });
      const [row] = await db.select().from(programLessons).where(eq(programLessons.id, first.id));
      expect(row).toMatchObject({ transcriptStatus: "pending", transcript: null, sourceId: null });
      expect(
        program.courses[1]!.lessons!.find((l) => l.title === "Testing Widgets")?.description,
      ).toBeNull();
    });

    it("is idempotent: the same course URL returns the same program and changes nothing", async () => {
      const first = await newCompanion();
      const again = await createCompanionProgram({
        outline: first.outline,
        subject: "other",
        depth: "deep",
      });
      expect(again).toEqual({ programId: first.programId, created: false });
      const after = await getProgram(first.programId);
      expect(after.subject).toBe("widgets");
      expect(after.depth).toBe("working");
      expect(after.courseCount).toBe(FIXTURE_COUNTS.sections);
    });

    it("keeps one program when two builds race", async () => {
      const outline = syntheticOutline(nextSlug());
      const [a, b] = await Promise.all([
        createCompanionProgram({ outline }),
        createCompanionProgram({ outline }),
      ]);
      programIds.push(a.programId, b.programId);
      expect(a.programId).toBe(b.programId);
      expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    });

    it("uses a given subject and depth, and falls back to the hint then general", async () => {
      const given = await newCompanion({ subject: "  Machine   Learning ", depth: "deep" });
      expect(given.program).toMatchObject({ subject: "machine-learning", depth: "deep" });

      const noHint = syntheticOutline(nextSlug());
      delete noHint.subjectHint;
      const general = await createCompanionProgram({ outline: noHint });
      programIds.push(general.programId);
      expect((await getProgram(general.programId)).subject).toBe("general");
    });

    it("refuses a bad depth, an over-long subject and an unknown site", async () => {
      const outline = syntheticOutline(nextSlug());
      expect(
        (await refusal(createCompanionProgram({ outline, depth: "epic" as never }))).message,
      ).toMatch(/depth/);
      expect(
        (await refusal(createCompanionProgram({ outline, subject: "x".repeat(41) }))).message,
      ).toMatch(/subject/);
      const elsewhere = { ...outline, courseUrl: "https://example.com/courses/x/" };
      await refusal(createCompanionProgram({ outline: elsewhere }));
    });

    it("refuses a lesson link outside the course, a repeated link and an empty outline", async () => {
      const outline = syntheticOutline(nextSlug());
      const lesson = outline.sections[0]!.lessons[0]!;
      const offSite: CourseOutline = {
        ...outline,
        sections: [
          { ...outline.sections[0]!, lessons: [{ ...lesson, url: "https://example.com/a/" }] },
        ],
      };
      await refusal(createCompanionProgram({ outline: offSite }));
      const repeated: CourseOutline = {
        ...outline,
        sections: [{ ...outline.sections[0]!, lessons: [lesson, lesson] }],
      };
      await refusal(createCompanionProgram({ outline: repeated }));
      await refusal(createCompanionProgram({ outline: { ...outline, sections: [] } }));
      await refusal(
        createCompanionProgram({
          outline: { ...outline, sections: [{ title: "Empty", lessons: [] }] },
        }),
      );
      const [row] = await db
        .select()
        .from(programs)
        .where(eq(programs.companionUrl, outline.courseUrl));
      expect(row).toBeUndefined();
    });

    it("enforces the section and lesson limits", async () => {
      const outline = syntheticOutline(nextSlug());
      const lesson = (n: number) => ({ title: `L${n}`, url: `${outline.courseUrl}l-${n}/` });
      const sections = (count: number, each: number): CourseOutline["sections"] =>
        Array.from({ length: count }, (_, s) => ({
          title: `S${s}`,
          lessons: Array.from({ length: each }, (_, l) => lesson(s * 1000 + l)),
        }));
      await refusal(createCompanionProgram({ outline: { ...outline, sections: sections(31, 1) } }));
      await refusal(
        createCompanionProgram({ outline: { ...outline, sections: sections(10, 31) } }),
      );
      const [row] = await db
        .select()
        .from(programs)
        .where(eq(programs.companionUrl, outline.courseUrl));
      expect(row).toBeUndefined();
    });

    it("deleting the program removes its courses and lessons", async () => {
      const { programId, program } = await newCompanion();
      const courseIds = program.courses.map((c) => c.id);
      await deleteProgram(programId);
      expect(
        await db.select().from(programCourses).where(inArray(programCourses.id, courseIds)),
      ).toEqual([]);
      expect(
        await db.select().from(programLessons).where(inArray(programLessons.courseId, courseIds)),
      ).toEqual([]);
    });
  });

  describe("startCompanionFromUrl", () => {
    it("fetches the course page once, parses it and creates the program", async () => {
      const slug = nextSlug();
      const fetchPage = vi.fn(async (url: string) => ({
        html: syntheticHtml(slug),
        finalUrl: url,
      }));
      const lessonUrl = `https://master.dev/courses/${slug}/hello-widgets/?utm=x`;
      const result = await startCompanionFromUrl(
        { url: lessonUrl, depth: "overview" },
        { fetchPage },
      );
      programIds.push(result.programId);

      expect(result.created).toBe(true);
      // A lesson URL resolves to its course, and only the course page is fetched.
      expect(fetchPage).toHaveBeenCalledTimes(1);
      expect(fetchPage).toHaveBeenCalledWith(`https://master.dev/courses/${slug}/`);
      const program = await getProgram(result.programId);
      expect(program).toMatchObject({ depth: "overview", subject: "widgets" });
      expect(program.companion?.lessonCount).toBe(FIXTURE_COUNTS.lessons);
    });

    it("returns the existing program without fetching again", async () => {
      const { outline, programId } = await newCompanion();
      const fetchPage = vi.fn();
      const result = await startCompanionFromUrl({ url: outline.courseUrl }, { fetchPage });
      expect(result).toEqual({ programId, created: false });
      expect(fetchPage).not.toHaveBeenCalled();
    });

    it("says the outline could not be read when the page has none", async () => {
      const slug = nextSlug();
      const fetchPage = async (url: string) => ({
        html: "<html><body>Nothing here</body></html>",
        finalUrl: url,
      });
      const error = await refusal(
        startCompanionFromUrl({ url: `https://master.dev/courses/${slug}/` }, { fetchPage }),
      );
      expect(error.message).toBe("Loopwise could not read this course outline.");
    });

    it("refuses a page that redirected to a different course", async () => {
      const slug = nextSlug();
      const fetchPage = async () => ({
        html: syntheticHtml(slug),
        finalUrl: "https://master.dev/courses/someone-else/",
      });
      await refusal(
        startCompanionFromUrl({ url: `https://master.dev/courses/${slug}/` }, { fetchPage }),
      );
    });

    it("refuses an address no adapter reads, without fetching", async () => {
      const fetchPage = vi.fn();
      const error = await refusal(
        startCompanionFromUrl({ url: "https://example.com/courses/a/" }, { fetchPage }),
      );
      expect(error.message).toMatch(/cannot follow courses on that site/);
      expect(fetchPage).not.toHaveBeenCalled();
    });

    it("passes a fetch failure through as the fetcher's own message", async () => {
      const slug = nextSlug();
      const fetchPage = async () => {
        throw new ServiceError("That page could not be reached.");
      };
      const error = await refusal(
        startCompanionFromUrl({ url: `https://master.dev/courses/${slug}/` }, { fetchPage }),
      );
      expect(error.message).toBe("That page could not be reached.");
    });
  });

  describe("watched marks and the gate", () => {
    it("marks and clears one lesson, keeping the first watched time on a repeat", async () => {
      const { program } = await newCompanion();
      const lesson = program.courses[0]!.lessons![0]!;
      expect(await setLessonWatched(lesson.id, true)).toEqual({ programId: program.id });
      const [first] = await db
        .select()
        .from(programLessons)
        .where(eq(programLessons.id, lesson.id));
      expect(first?.watchedAt).toBeInstanceOf(Date);
      await setLessonWatched(lesson.id, true);
      const [again] = await db
        .select()
        .from(programLessons)
        .where(eq(programLessons.id, lesson.id));
      expect(again?.watchedAt).toEqual(first?.watchedAt);

      await setLessonWatched(lesson.id, false);
      const [cleared] = await db
        .select()
        .from(programLessons)
        .where(eq(programLessons.id, lesson.id));
      expect(cleared?.watchedAt).toBeNull();
    });

    it("moves the lock reason as lessons are watched", async () => {
      const { program } = await newCompanion();
      const [one, two] = program.courses;
      expect(one!.state).toBe("locked");
      expect(one!.reasons).toEqual(["Watch the 2 remaining lessons in this section first."]);
      expect(two!.reasons).toEqual([
        "Start Section 1: First Steps first, then watch the 3 remaining lessons here.",
      ]);

      await setLessonWatched(one!.lessons![0]!.id, true);
      expect((await getProgram(program.id)).courses[0]!.reasons).toEqual([
        "Watch the 1 remaining lesson in this section first.",
      ]);

      await setLessonWatched(one!.lessons![1]!.id, true);
      const ready = await getProgram(program.id);
      expect(ready.courses[0]).toMatchObject({ state: "ready", reasons: [] });
      expect(ready.companion?.watchedCount).toBe(2);
      expect(
        await listStartableCourses().then((l) => l.filter((c) => c.programId === program.id)),
      ).toHaveLength(1);
    });

    it("marks and clears a whole section", async () => {
      const { program } = await newCompanion();
      const section = program.courses[1]!;
      await setSectionWatched(section.id, true);
      const watched = await getProgram(program.id);
      expect(watched.courses[1]!.lessons!.every((l) => l.watchedAt !== null)).toBe(true);
      expect(watched.courses[0]!.lessons!.every((l) => l.watchedAt === null)).toBe(true);
      expect(watched.companion?.watchedCount).toBe(3);

      await setSectionWatched(section.id, false);
      expect((await getProgram(program.id)).companion?.watchedCount).toBe(0);
    });

    it("tracks the next lesson to watch across sections", async () => {
      const { program } = await newCompanion();
      expect(program.companion?.nextLesson).toMatchObject({
        title: "Hello Widgets",
        sectionPosition: 1,
        minutes: 5,
      });
      await setSectionWatched(program.courses[0]!.id, true);
      expect((await getProgram(program.id)).companion?.nextLesson).toMatchObject({
        title: "Composing Widgets",
        sectionPosition: 2,
      });
      for (const course of program.courses) await setSectionWatched(course.id, true);
      expect((await getProgram(program.id)).companion?.nextLesson).toBeNull();
    });

    it("refuses unknown or malformed ids", async () => {
      expect((await refusal(setLessonWatched("nope", true))).code).toBe("not_found");
      expect((await refusal(setLessonWatched(crypto.randomUUID(), true))).code).toBe("not_found");
      expect((await refusal(setSectionWatched(crypto.randomUUID(), true))).code).toBe("not_found");
    });

    it("refuses to mark the section of an ordinary program", async () => {
      const { createProgram } = await import("@/server/services/programs");
      const { programId } = await createProgram({
        title: `BE-${run} ordinary`,
        subject: `zz${run}`,
        depth: "working",
        courses: [{ title: "One" }],
      });
      programIds.push(programId);
      const [course] = (await getProgram(programId)).courses;
      await refusal(setSectionWatched(course!.id, true));
    });

    it("lists a companion as a program summary with its companion facts", async () => {
      const { programId } = await newCompanion();
      const summary = (await listPrograms()).find((p) => p.id === programId);
      expect(summary?.companion).toMatchObject({
        lessonCount: FIXTURE_COUNTS.lessons,
        watchedCount: 0,
      });
      expect(summary?.companion?.lastActiveAt).toBeInstanceOf(Date);
    });
  });

  describe("updatePlannedCourses", () => {
    it("refuses a companion program and leaves its sections alone", async () => {
      const { program } = await newCompanion();
      const error = await refusal(updatePlannedCourses(program.id, [{ title: "Anything" }]));
      expect(error.message).toBe(
        "This program follows its course, so its sections come from the course outline.",
      );
      expect((await getProgram(program.id)).courseCount).toBe(FIXTURE_COUNTS.sections);
    });
  });
});
