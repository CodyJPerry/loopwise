import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CourseView, LessonView, ProgramDetail } from "@/server/services/programs";

// The program page for a companion program, with its services stubbed: lessons per section with
// Watch links, durations, descriptions and Watched toggles, Mark section watched, the companion
// gate copy, Start without a required pick, and no planned-course editor. Made-up course data.

const lesson = (id: string, position: number, watched: boolean, description: string | null) =>
  ({
    id,
    position,
    title: `FB-Lesson ${id}`,
    url: `https://course.example/courses/fb-course/${id}/`,
    description,
    startSeconds: 0,
    endSeconds: 599,
    durationSeconds: 600,
    minutes: 10,
    watchedAt: watched ? new Date("2026-12-20T10:00:00Z") : null,
  }) satisfies LessonView;

const course = (over: Partial<CourseView> & Pick<CourseView, "id" | "position">): CourseView => ({
  title: `FB-Section ${over.position}`,
  goal: null,
  topicId: null,
  completedAt: null,
  state: "locked",
  reasons: [],
  progress: null,
  ...over,
});

const PROGRAM: ProgramDetail = {
  id: "p1",
  title: "FB-Companion course",
  subject: "artificial-intelligence",
  depth: "working",
  goal: "Solidify FB-Companion course by FB-Teacher",
  courseCount: 3,
  completedCount: 0,
  current: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  companion: {
    site: "master-dev",
    url: "https://course.example/courses/fb-course/",
    lessonCount: 5,
    watchedCount: 2,
    nextLesson: null,
    lastActiveAt: new Date("2026-12-20T10:00:00Z"),
  },
  courses: [
    course({
      id: "c1",
      position: 1,
      state: "ready",
      lessons: [lesson("l1", 1, true, "First lesson summary."), lesson("l2", 2, true, null)],
    }),
    course({
      id: "c2",
      position: 2,
      reasons: [
        "Start Section 1: FB-Section 1 first.",
        "Watch the 2 remaining lessons in this section first.",
      ],
      lessons: [lesson("l3", 1, false, "Third."), lesson("l4", 2, false, "Fourth.")],
    }),
    course({ id: "c3", position: 3, lessons: [lesson("l5", 1, false, null)] }),
  ],
};

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("notFound");
  }),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/server/actions/programs", () => ({
  startCourseAction: vi.fn(),
  updatePlannedCoursesAction: vi.fn(),
  updateProgramAction: vi.fn(),
  deleteProgramAction: vi.fn(),
}));
vi.mock("@/server/actions/companion", () => ({
  setLessonWatchedAction: vi.fn(),
  setSectionWatchedAction: vi.fn(),
  startCompanionFromUrlAction: vi.fn(),
}));
vi.mock("@/server/services/programs", () => ({ getProgram: vi.fn(async () => PROGRAM) }));
vi.mock("@/server/services/library", () => ({
  listLibrary: vi.fn(async () => []),
  listSubjects: vi.fn(async () => []),
}));

const { default: ProgramPage } = await import("@/app/programs/[id]/page");

const render = async () =>
  renderToStaticMarkup(
    await ProgramPage({
      params: Promise.resolve({ id: "p1" }),
      searchParams: Promise.resolve({}),
    }),
  );

describe("program page: companion", () => {
  it("says what it follows and how much is watched", async () => {
    const html = await render();
    expect(html).toContain("Companion to");
    expect(html).toMatch(
      /href="https:\/\/course\.example\/courses\/fb-course\/" target="_blank" rel="noopener noreferrer"/,
    );
    expect(html).toContain("on master.dev");
    expect(html).toMatch(/2 of 5<\/span> <span[^>]*>lessons watched/);
    expect(html).toMatch(/0 of 3<\/span> <span[^>]*>sections completed/);
  });

  it("lists each lesson with Watch, duration, description and a Watched toggle", async () => {
    const html = await render();
    for (const id of ["l1", "l2", "l3", "l4", "l5"]) {
      expect(html).toContain(`FB-Lesson ${id}`);
      expect(html).toContain(`id="lesson-${id}-watched"`);
      expect(html).toContain(`href="https://course.example/courses/fb-course/${id}/"`);
    }
    expect(html).toContain("10 min");
    expect(html).toContain("First lesson summary.");
    expect(html).toMatch(/id="lesson-l1-watched" type="checkbox"[^>]*checked=""/);
    expect(html).not.toMatch(/id="lesson-l3-watched" type="checkbox"[^>]*checked=""/);
  });

  it("shows the companion gate copy and Mark section watched", async () => {
    const html = await render();
    expect(html).toContain("Start Section 1: FB-Section 1 first.");
    expect(html).toContain("Watch the 2 remaining lessons in this section first.");
    expect(html).toContain("Mark section watched");
    // Section 1 is fully watched, so its button undoes it.
    expect(html).toContain("Mark section unwatched");
  });

  it("starts a ready section with no pick and offers library sources as an extra", async () => {
    const html = await render();
    expect(html).toContain("Start Section 1");
    expect(html).toContain('name="courseId" value="c1"');
    expect(html).toContain("Add library sources too");
    expect(html).not.toContain("Start Section 2");
  });

  it("hides the planned-course editor", async () => {
    const html = await render();
    expect(html).toContain(">Sections<");
    expect(html).not.toContain("Edit courses");
  });
});
