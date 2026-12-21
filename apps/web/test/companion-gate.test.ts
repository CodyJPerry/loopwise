// The companion rule of the course gate, pure. Ordinary courses keep the rule in
// course-state.test.ts; this file proves a companion section differs only where it should.
import { describe, expect, it } from "vitest";
import { decideCourseState, type CourseGateInput } from "@/lib/course-state";

const done = new Date("2026-12-01T10:00:00Z");

const section = (over: Partial<CourseGateInput> = {}): CourseGateInput => ({
  position: 2,
  title: "Agent Basics",
  completedAt: null,
  topicId: null,
  previous: { position: 1, title: "Introduction", completedAt: null, topicId: "topic-1" },
  topicProgress: null,
  companion: { lessonCount: 3, watchedCount: 3 },
  ...over,
});

describe("decideCourseState for a companion section", () => {
  it("is ready when the previous section is started and every lesson is watched", () => {
    expect(decideCourseState(section())).toEqual({ state: "ready", reasons: [] });
  });

  it("does not wait for the previous section to be completed, only started", () => {
    const started = section({
      previous: { position: 1, title: "Introduction", completedAt: null, topicId: "t" },
    });
    expect(decideCourseState(started).state).toBe("ready");
    const completed = section({
      previous: { position: 1, title: "Introduction", completedAt: done, topicId: null },
    });
    expect(decideCourseState(completed).state).toBe("ready");
  });

  it("locks while the previous section has no topic and is not completed", () => {
    const result = decideCourseState(
      section({
        previous: { position: 1, title: "Introduction", completedAt: null, topicId: null },
      }),
    );
    expect(result).toEqual({
      state: "locked",
      reasons: ["Start Section 1: Introduction first."],
    });
  });

  it("locks with the remaining lesson count, singular and plural", () => {
    expect(decideCourseState(section({ companion: { lessonCount: 3, watchedCount: 1 } }))).toEqual({
      state: "locked",
      reasons: ["Watch the 2 remaining lessons in this section first."],
    });
    expect(decideCourseState(section({ companion: { lessonCount: 3, watchedCount: 2 } }))).toEqual({
      state: "locked",
      reasons: ["Watch the 1 remaining lesson in this section first."],
    });
  });

  it("gives one combined sentence when both reasons apply, singular and plural", () => {
    const both = (watchedCount: number) =>
      decideCourseState(
        section({
          previous: { position: 1, title: "Introduction", completedAt: null, topicId: null },
          companion: { lessonCount: 4, watchedCount },
        }),
      );
    expect(both(0)).toEqual({
      state: "locked",
      reasons: ["Start Section 1: Introduction first, then watch the 4 remaining lessons here."],
    });
    expect(both(3).reasons).toEqual([
      "Start Section 1: Introduction first, then watch the 1 remaining lesson here.",
    ]);
  });

  it("opens the first section on its lessons alone", () => {
    expect(
      decideCourseState(
        section({ position: 1, previous: null, companion: { lessonCount: 2, watchedCount: 0 } }),
      ),
    ).toEqual({
      state: "locked",
      reasons: ["Watch the 2 remaining lessons in this section first."],
    });
    expect(decideCourseState(section({ position: 1, previous: null })).state).toBe("ready");
  });

  it("never locks a started section, even if a watched mark was cleared", () => {
    const started = section({
      topicId: "topic-2",
      companion: { lessonCount: 3, watchedCount: 0 },
      previous: { position: 1, title: "Introduction", completedAt: null, topicId: null },
    });
    expect(decideCourseState(started)).toEqual({ state: "in-progress", reasons: [] });
  });

  it("keeps completion sticky and mastery decisive", () => {
    expect(decideCourseState(section({ completedAt: done })).state).toBe("completed");
    expect(
      decideCourseState(
        section({ topicId: "t", topicProgress: { moduleCount: 3, masteredCount: 3 } }),
      ).state,
    ).toBe("completed");
  });

  it("treats a section with no lessons as unlocked by watching", () => {
    expect(
      decideCourseState(section({ companion: { lessonCount: 0, watchedCount: 0 } })).state,
    ).toBe("ready");
  });
});

describe("ordinary courses are unchanged by the companion field", () => {
  const ordinary = (over: Partial<CourseGateInput> = {}): CourseGateInput =>
    section({ companion: null, ...over });

  it("still requires the previous course to be completed, not just started", () => {
    expect(decideCourseState(ordinary())).toEqual({
      state: "locked",
      reasons: ["Finish Course 1: Introduction first."],
    });
  });

  it("ignores watched counts and an absent companion field alike", () => {
    const { companion: _omitted, ...withoutField } = section();
    const base = {
      ...withoutField,
      previous: { position: 1, title: "Introduction", completedAt: done },
    };
    expect(decideCourseState(base).state).toBe("ready");
    expect(decideCourseState({ ...base, companion: null }).state).toBe("ready");
  });
});
