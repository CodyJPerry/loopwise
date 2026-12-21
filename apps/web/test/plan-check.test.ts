import { describe, expect, it } from "vitest";
import { checkableCourse, decidePlanCheck } from "@/lib/plan-check";
import type { ReplanStatus } from "@/lib/program-draft";

const done = new Date("2026-12-01T10:00:00Z");

type Course = {
  id: string;
  position: number;
  title: string;
  completedAt: Date | null;
  topicId: string | null;
};

const completed = (position: number): Course => ({
  id: `c${position}`,
  position,
  title: `Course ${position}`,
  completedAt: done,
  topicId: `t${position}`,
});
const started = (position: number): Course => ({ ...completed(position), completedAt: null });
const planned = (position: number): Course => ({
  ...completed(position),
  completedAt: null,
  topicId: null,
});

const replan = (
  afterCourseId: string,
  status: ReplanStatus,
  id = `r-${afterCourseId}-${status}`,
) => ({
  id,
  afterCourseId,
  status,
  error: status === "failed" ? "Interrupted; try again" : null,
});

const decide = (courses: Course[], replans: ReturnType<typeof replan>[] = [], over = {}) =>
  decidePlanCheck({ drafted: true, companion: false, courses, replans, ...over });

describe("checkableCourse", () => {
  it("is the latest completed course with an unstarted course after it", () => {
    const courses = [completed(1), completed(2), planned(3), planned(4)];
    expect(checkableCourse(courses)?.id).toBe("c2");
  });

  it("still offers the completed course while the next one is in progress, if one is planned later", () => {
    expect(checkableCourse([completed(1), started(2), planned(3)])?.id).toBe("c1");
  });

  it("is null when every course after the latest completed one has started", () => {
    expect(checkableCourse([completed(1), started(2)])).toBeNull();
    expect(checkableCourse([completed(1), completed(2)])).toBeNull();
  });

  it("is null before any course is completed, and ignores input order", () => {
    expect(checkableCourse([planned(2), started(1)])).toBeNull();
    expect(checkableCourse([planned(3), completed(1), planned(2)])?.id).toBe("c1");
  });
});

describe("decidePlanCheck", () => {
  const courses = [completed(1), planned(2), planned(3)];

  it("offers a check after a completed course that has no check yet", () => {
    expect(decide(courses)).toEqual({
      open: [],
      offer: { course: courses[0], lastError: null },
      decided: null,
    });
  });

  it("shows nothing for a program typed by hand or a companion", () => {
    const none = { open: [], offer: null, decided: null };
    expect(decide(courses, [], { drafted: false })).toEqual(none);
    expect(decide(courses, [replan("c1", "ready")], { companion: true })).toEqual(none);
  });

  it("lists a queued, running or ready check instead of offering another", () => {
    for (const status of ["queued", "running", "ready"] as const) {
      const r = replan("c1", status);
      expect(decide(courses, [r])).toEqual({ open: [r], offer: null, decided: null });
    }
  });

  it("offers the check again after a failed one, with its error", () => {
    const state = decide(courses, [replan("c1", "failed")]);
    expect(state.offer).toEqual({ course: courses[0], lastError: "Interrupted; try again" });
    expect(state.open).toEqual([]);
  });

  it("allows one decided check per completed course", () => {
    for (const status of ["accepted", "dismissed"] as const) {
      expect(decide(courses, [replan("c1", status)])).toEqual({
        open: [],
        offer: null,
        decided: { position: 1, status },
      });
    }
  });

  it("reads only the newest check for the course (listReplans is newest first)", () => {
    const state = decide(courses, [replan("c1", "dismissed"), replan("c1", "failed")]);
    expect(state.decided).toEqual({ position: 1, status: "dismissed" });
    expect(state.offer).toBeNull();
  });

  it("keeps an older ready check visible when a later course is now the one to check", () => {
    const later = [completed(1), completed(2), planned(3)];
    const older = replan("c1", "ready");
    const state = decide(later, [older]);
    expect(state.open).toEqual([older]);
    expect(state.offer?.course.id).toBe("c2");
  });
});
