import { describe, expect, it } from "vitest";
import {
  PROGRAM_DEPTH_HOURS,
  PROGRAM_DEPTHS,
  decideCourseState,
  topicDepthFor,
  type CourseGateInput,
} from "@/lib/course-state";

const done = new Date("2026-12-01T10:00:00Z");

const course = (over: Partial<CourseGateInput> = {}): CourseGateInput => ({
  position: 2,
  title: "Functions",
  completedAt: null,
  topicId: null,
  previous: { position: 1, title: "Foundations", completedAt: done },
  topicProgress: null,
  ...over,
});

describe("decideCourseState", () => {
  it("opens course 1 (no previous course) as ready", () => {
    expect(decideCourseState(course({ position: 1, previous: null }))).toEqual({
      state: "ready",
      reasons: [],
    });
  });

  it("locks a course while the previous one is not completed, with the reason", () => {
    const result = decideCourseState(
      course({ previous: { position: 1, title: "Foundations", completedAt: null } }),
    );
    expect(result).toEqual({
      state: "locked",
      reasons: ["Finish Course 1: Foundations first."],
    });
  });

  it("names the immediate previous course in the reason", () => {
    const result = decideCourseState(
      course({
        position: 4,
        previous: { position: 3, title: "Async code", completedAt: null },
      }),
    );
    expect(result.reasons).toEqual(["Finish Course 3: Async code first."]);
  });

  it("is ready when unlocked and not started", () => {
    expect(decideCourseState(course())).toEqual({ state: "ready", reasons: [] });
  });

  it("is in progress when unlocked, started and not completed", () => {
    expect(
      decideCourseState(
        course({ topicId: "t1", topicProgress: { moduleCount: 5, masteredCount: 2 } }),
      ),
    ).toEqual({ state: "in-progress", reasons: [] });
  });

  it("stays in progress for a started course whose path does not exist yet", () => {
    expect(decideCourseState(course({ topicId: "t1", topicProgress: null })).state).toBe(
      "in-progress",
    );
  });

  it("is completed when every module of the topic is mastered", () => {
    expect(
      decideCourseState(
        course({ topicId: "t1", topicProgress: { moduleCount: 4, masteredCount: 4 } }),
      ),
    ).toEqual({ state: "completed", reasons: [] });
  });

  it("is completed through completedAt even when progress says otherwise (sticky)", () => {
    for (const topicProgress of [
      { moduleCount: 6, masteredCount: 2 },
      { moduleCount: 0, masteredCount: 0 },
      null,
    ]) {
      expect(
        decideCourseState(course({ completedAt: done, topicId: "t1", topicProgress })).state,
      ).toBe("completed");
    }
  });

  it("stays completed after its topic is deleted", () => {
    expect(decideCourseState(course({ completedAt: done, topicId: null })).state).toBe("completed");
  });

  it("does not count a path with zero modules as completed", () => {
    expect(
      decideCourseState(
        course({ topicId: "t1", topicProgress: { moduleCount: 0, masteredCount: 0 } }),
      ).state,
    ).toBe("in-progress");
  });

  it("stays in progress while some modules are not mastered", () => {
    expect(
      decideCourseState(
        course({ topicId: "t1", topicProgress: { moduleCount: 3, masteredCount: 2 } }),
      ).state,
    ).toBe("in-progress");
  });

  it("a locked course with a completedAt of its own is still completed", () => {
    const result = decideCourseState(
      course({
        completedAt: done,
        previous: { position: 1, title: "Foundations", completedAt: null },
      }),
    );
    expect(result.state).toBe("completed");
  });

  it("never uses dashes or the word fail in a reason", () => {
    const text = JSON.stringify(
      decideCourseState(course({ previous: { position: 1, title: "A", completedAt: null } })),
    );
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text.toLowerCase()).not.toContain("fail");
  });
});

describe("program depths", () => {
  it("lists three depths with their hours", () => {
    expect(PROGRAM_DEPTHS).toEqual(["overview", "working", "deep"]);
    expect(PROGRAM_DEPTH_HOURS).toEqual({ overview: 10, working: 40, deep: 100 });
  });

  it("maps each depth to a topic depth", () => {
    expect(topicDepthFor("overview")).toBe("skim");
    expect(topicDepthFor("working")).toBe("learn");
    expect(topicDepthFor("deep")).toBe("master");
  });
});
