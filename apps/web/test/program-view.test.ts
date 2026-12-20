import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The components import the real server actions; stub them so no database is touched.
vi.mock("@/server/actions/programs", () => ({
  createProgramAction: vi.fn(),
  updateProgramAction: vi.fn(),
  updatePlannedCoursesAction: vi.fn(),
  startCourseAction: vi.fn(),
  deleteProgramAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

import type { CourseView, ProgramSummary } from "@/server/services/programs";
import {
  courseStateLabel,
  depthLabel,
  isStarted,
  programContinue,
  programProgressLine,
  startRequest,
} from "@/lib/program-view";

const { ProgramCard } = await import("@/components/programs/program-card");
const { ProgramCourses } = await import("@/components/programs/program-courses");

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const course = (over: Partial<CourseView> & Pick<CourseView, "state">): CourseView => ({
  id: "c1",
  position: 1,
  title: "Foundations",
  goal: null,
  topicId: null,
  completedAt: null,
  reasons: [],
  progress: null,
  ...over,
});

const SUMMARY: ProgramSummary = {
  id: "p1",
  title: "JavaScript",
  subject: "javascript",
  depth: "working",
  goal: null,
  courseCount: 6,
  completedCount: 1,
  current: { id: "c2", position: 2, title: "Scope", state: "ready", topicId: null },
};

describe("program display rules", () => {
  it("labels depth with hours", () => {
    expect(depthLabel("overview")).toBe("Overview, about 10 h");
    expect(depthLabel("working")).toBe("Working, about 40 h");
    expect(depthLabel("deep")).toBe("Deep, 100 h or more");
  });

  it("describes where a program is", () => {
    expect(programProgressLine(SUMMARY)).toBe("Course 2 of 6 · 1 completed");
    expect(programProgressLine({ ...SUMMARY, current: null, completedCount: 6 })).toBe(
      "All 6 courses completed",
    );
    expect(programProgressLine({ courseCount: 1, completedCount: 1, current: null })).toBe(
      "Course completed",
    );
  });

  it("sends Continue to the topic, the start dialog, or the program", () => {
    expect(programContinue(SUMMARY)).toEqual({
      href: "/programs/p1?start=c2",
      label: "Start course 2",
    });
    expect(
      programContinue({
        ...SUMMARY,
        current: { ...SUMMARY.current!, state: "in-progress", topicId: "t2" },
      }),
    ).toEqual({ href: "/topics/t2", label: "Continue" });
    expect(programContinue({ ...SUMMARY, current: null })).toEqual({
      href: "/programs/p1",
      label: "Open program",
    });
  });

  it("names course states, including a completed course whose topic was deleted", () => {
    expect(courseStateLabel(course({ state: "completed", topicId: "t1" }))).toBe("Completed");
    expect(courseStateLabel(course({ state: "completed" }))).toBe("Completed (topic deleted)");
    expect(courseStateLabel(course({ state: "ready" }))).toBe("Ready to start");
    expect(
      courseStateLabel(
        course({
          state: "in-progress",
          topicId: "t1",
          progress: { moduleCount: 3, masteredCount: 1, label: null, status: "Not Yet, in 3 h" },
        }),
      ),
    ).toBe("Not Yet, in 3 h");
  });

  it("treats a course with a topic or a completion as started", () => {
    expect(isStarted({ topicId: null, completedAt: null })).toBe(false);
    expect(isStarted({ topicId: "t1", completedAt: null })).toBe(true);
    expect(isStarted({ topicId: null, completedAt: new Date() })).toBe(true);
  });

  it("opens ?start only for a ready course and explains the rest", () => {
    const courses = [
      course({ id: "a", state: "in-progress", topicId: "t" }),
      course({ id: "b", position: 2, state: "locked", reasons: ["Finish Course 1: X first."] }),
      course({ id: "c", position: 3, state: "ready" }),
    ];
    expect(startRequest(courses, null)).toBeNull();
    expect(startRequest(courses, "zzz")).toBeNull();
    expect(startRequest(courses, "c")).toMatchObject({ kind: "open", course: { id: "c" } });
    expect(startRequest(courses, "b")).toEqual({
      kind: "blocked",
      message: "Course 2 is locked. Finish Course 1: X first.",
    });
    expect(startRequest(courses, "a")).toEqual({
      kind: "blocked",
      message: "Course 1 has already started.",
    });
  });
});

describe("program components", () => {
  it("renders a program card with depth, progress and the start link", () => {
    const html = renderToStaticMarkup(createElement(ProgramCard, { program: SUMMARY, index: 0 }));
    const words = text(html);
    expect(words).toContain("Working, about 40 h");
    expect(words).toContain("Course 2 of 6 · 1 completed");
    expect(words).toContain("Start course 2");
    expect(html).toContain('href="/programs/p1?start=c2"');
    expect(words).not.toMatch(DASHES);
  });

  it("renders each course state with words, not colour alone", () => {
    const html = renderToStaticMarkup(
      createElement(ProgramCourses, {
        programId: "p1",
        subject: "javascript",
        entries: [],
        startId: null,
        courses: [
          course({ id: "a", state: "completed", topicId: "t1", completedAt: new Date() }),
          course({
            id: "b",
            position: 2,
            title: "Scope",
            state: "in-progress",
            topicId: "t2",
            progress: {
              moduleCount: 4,
              masteredCount: 1,
              label: "Module 2 of 4 · 1 mastered",
              status: "In progress",
            },
          }),
          course({
            id: "c",
            position: 3,
            title: "Async",
            state: "locked",
            reasons: ["Finish Course 2: Scope first."],
          }),
        ],
      }),
    );
    const words = text(html);
    expect(words).toContain("Completed");
    expect(words).toContain("Module 2 of 4 · 1 mastered");
    expect(html).toContain('href="/topics/t2"');
    expect(words).toContain("Course 3: Async , locked");
    expect(words).toContain("Finish Course 2: Scope first.");
    expect(words).not.toMatch(DASHES);
  });
});
