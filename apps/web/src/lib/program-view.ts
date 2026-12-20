// Display rules for programs and courses. Pure (type-only service imports), so the words are
// tested without rendering.
import { PROGRAM_DEPTH_HOURS, type ProgramDepth } from "@/lib/course-state";
import type { CourseView, ProgramSummary } from "@/server/services/programs";

/** Most courses a program can hold (the service enforces the same limit). */
export { GOAL_MAX_LENGTH, MAX_COURSES, TITLE_MAX_LENGTH } from "@/lib/course-state";

export const PROGRAM_DEPTH_COPY: Record<ProgramDepth, { label: string; blurb: string }> = {
  overview: { label: "Overview", blurb: "The shape of the subject and its core ideas." },
  working: { label: "Working", blurb: "Enough to build real things on your own." },
  deep: { label: "Deep", blurb: "Internals, edge cases and the why behind them." },
};

/** "about 40 h", or "100 h or more" for Deep. */
export function depthHours(depth: ProgramDepth): string {
  const hours = PROGRAM_DEPTH_HOURS[depth];
  return depth === "deep" ? `${hours} h or more` : `about ${hours} h`;
}

/** "Working, about 40 h". */
export const depthLabel = (depth: ProgramDepth): string =>
  `${PROGRAM_DEPTH_COPY[depth].label}, ${depthHours(depth)}`;

/** "Course 2 of 6 · 1 completed", or "All 6 courses completed". */
export function programProgressLine(
  p: Pick<ProgramSummary, "courseCount" | "completedCount" | "current">,
): string {
  if (p.courseCount === 0) return "No courses yet";
  if (!p.current) {
    return p.courseCount === 1 ? "Course completed" : `All ${p.courseCount} courses completed`;
  }
  return `Course ${p.current.position} of ${p.courseCount} · ${p.completedCount} completed`;
}

export const startHref = (programId: string, courseId: string): string =>
  `/programs/${programId}?start=${courseId}`;

/**
 * Where a program card's button goes: the current course's topic when it has started, the start
 * dialog when it is ready, otherwise the program page.
 */
export function programContinue(p: Pick<ProgramSummary, "id" | "current">): {
  href: string;
  label: string;
} {
  const c = p.current;
  if (c?.topicId) return { href: `/topics/${c.topicId}`, label: "Continue" };
  if (c?.state === "ready")
    return { href: startHref(p.id, c.id), label: `Start course ${c.position}` };
  return { href: `/programs/${p.id}`, label: "Open program" };
}

/** Courses with a topic or a completion are started; they form a fixed prefix of the list. */
export const isStarted = (c: Pick<CourseView, "topicId" | "completedAt">): boolean =>
  c.topicId !== null || c.completedAt !== null;

/** The state of a course in words for its pill. */
export function courseStateLabel(c: Pick<CourseView, "state" | "topicId" | "progress">): string {
  switch (c.state) {
    case "completed":
      return c.topicId ? "Completed" : "Completed (topic deleted)";
    case "in-progress":
      return c.progress?.status ?? "In progress";
    case "ready":
      return "Ready to start";
    case "locked":
      return "Locked";
  }
}

/**
 * What a `?start=` link should do: open the dialog for a ready course, or explain why it can't.
 * Unknown ids are ignored (null).
 */
export function startRequest(
  courses: CourseView[],
  courseId: string | null,
): { kind: "open"; course: CourseView } | { kind: "blocked"; message: string } | null {
  if (!courseId) return null;
  const course = courses.find((c) => c.id === courseId);
  if (!course) return null;
  if (course.state === "ready") return { kind: "open", course };
  if (course.state === "locked") {
    return {
      kind: "blocked",
      message: `Course ${course.position} is locked. ${course.reasons.join(" ")}`.trim(),
    };
  }
  return { kind: "blocked", message: `Course ${course.position} has already started.` };
}
