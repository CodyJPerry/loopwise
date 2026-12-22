// The course gate with a required project, pure: a fully mastered course needs a Met review, a
// course with no topic completes on the review alone, and older callers (no `project`) keep the
// mastery-only rule. The existing gate tests stay in course-state.test.ts and companion-gate.test.ts.
import { describe, expect, it } from "vitest";
import {
  decideCourseState,
  projectGateReason,
  type CourseGateInput,
  type CourseProjectGate,
} from "@/lib/course-state";

const done = new Date("2026-12-01T10:00:00Z");

const gate = (over: Partial<CourseProjectGate> = {}): CourseProjectGate => ({
  required: true,
  met: false,
  requiredMet: 0,
  requiredTotal: 4,
  hasBrief: true,
  kind: "course",
  ...over,
});

const course = (over: Partial<CourseGateInput> = {}): CourseGateInput => ({
  position: 1,
  title: "Basics",
  completedAt: null,
  topicId: "topic-1",
  previous: null,
  topicProgress: { moduleCount: 3, masteredCount: 3 },
  project: gate(),
  ...over,
});

describe("decideCourseState with a required project", () => {
  it("keeps a fully mastered course in progress, with the stories reason", () => {
    expect(decideCourseState(course({ project: gate({ requiredMet: 2 }) }))).toEqual({
      state: "in-progress",
      reasons: ["Finish the course project: 2 of 4 required stories met."],
    });
  });

  it("names the capstone", () => {
    expect(
      decideCourseState(
        course({ project: gate({ kind: "capstone", requiredMet: 5, requiredTotal: 7 }) }),
      ),
    ).toEqual({
      state: "in-progress",
      reasons: ["Finish the capstone project: 5 of 7 required stories met."],
    });
  });

  it("asks for the brief when there is none", () => {
    const result = decideCourseState(
      course({ project: gate({ hasBrief: false, requiredTotal: 0 }) }),
    );
    expect(result).toEqual({
      state: "in-progress",
      reasons: ["Get your project brief to finish this course."],
    });
    expect(projectGateReason(gate({ hasBrief: false }))).toBe(
      "Get your project brief to finish this course.",
    );
  });

  it("completes when mastered and the project is Met", () => {
    expect(decideCourseState(course({ project: gate({ met: true, requiredMet: 4 }) }))).toEqual({
      state: "completed",
      reasons: [],
    });
  });

  it("does not complete on a Met project alone while the reading is unfinished", () => {
    const partway = course({
      topicProgress: { moduleCount: 3, masteredCount: 1 },
      project: gate({ met: true }),
    });
    expect(decideCourseState(partway)).toEqual({ state: "in-progress", reasons: [] });
    expect(
      decideCourseState(course({ topicProgress: null, project: gate({ met: true }) })).state,
    ).toBe("in-progress");
  });

  it("completes a course with no topic on the Met review alone", () => {
    expect(
      decideCourseState(
        course({ topicId: null, topicProgress: null, project: gate({ met: true }) }),
      ),
    ).toEqual({ state: "completed", reasons: [] });
  });

  it("leaves a course with no topic ready until the review is Met", () => {
    expect(
      decideCourseState(course({ topicId: null, topicProgress: null, project: gate() })),
    ).toEqual({ state: "ready", reasons: [] });
  });

  it("keeps the next course locked until the previous course is completed", () => {
    const next = course({
      position: 2,
      title: "Next",
      topicId: null,
      topicProgress: null,
      previous: { position: 1, title: "Basics", completedAt: null, topicId: "topic-1" },
    });
    expect(decideCourseState(next)).toEqual({
      state: "locked",
      reasons: ["Finish Course 1: Basics first."],
    });
    const open = { ...next, previous: { position: 1, title: "Basics", completedAt: done } };
    expect(decideCourseState(open).state).toBe("ready");
  });

  it("keeps completed_at sticky whatever the project says", () => {
    expect(decideCourseState(course({ completedAt: done, project: gate() }))).toEqual({
      state: "completed",
      reasons: [],
    });
    expect(
      decideCourseState(course({ completedAt: done, topicProgress: null, project: gate() })).state,
    ).toBe("completed");
  });

  it("ignores the project for a companion section", () => {
    const section = course({
      topicProgress: null,
      topicId: null,
      companion: { lessonCount: 2, watchedCount: 2 },
      project: gate({ met: false }),
    });
    expect(decideCourseState(section)).toEqual({ state: "ready", reasons: [] });
    const mastered = course({
      companion: { lessonCount: 2, watchedCount: 2 },
      project: gate(),
    });
    expect(decideCourseState(mastered).state).toBe("completed");
  });

  it("keeps the mastery-only rule when no project is given or none is required", () => {
    expect(decideCourseState(course({ project: undefined })).state).toBe("completed");
    expect(decideCourseState(course({ project: null })).state).toBe("completed");
    expect(decideCourseState(course({ project: gate({ required: false }) })).state).toBe(
      "completed",
    );
  });
});
