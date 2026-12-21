// What the program page shows for "Check the plan against how this went", as a pure decision.
// A check belongs to one completed course and looks only at the planned tail after it, so the
// course to offer is the latest completed course that still has an unstarted course after it.
// Only a drafted, non-companion program can be checked. No database: the page passes the courses
// and the program's checks (newest first, as `listReplans` returns them).
import { isStarted } from "@/lib/program-view";
import type { ReplanStatus } from "@/lib/program-draft";
import type { CourseView } from "@/server/services/programs";

type CheckCourse = Pick<CourseView, "id" | "position" | "title" | "completedAt" | "topicId">;
type CheckReplan = {
  id: string;
  afterCourseId: string;
  status: ReplanStatus;
  error: string | null;
};

const OPEN: ReadonlySet<ReplanStatus> = new Set(["queued", "running", "ready"]);

export type PlanCheckState<R extends CheckReplan> = {
  /** Checks still running or waiting for Accept or Dismiss, newest first. */
  open: R[];
  /** The completed course a new check can follow, with the error of its last failed check. */
  offer: { course: CheckCourse; lastError: string | null } | null;
  /** The offered course's check was already decided: one check per completed course. */
  decided: { position: number; status: "accepted" | "dismissed" } | null;
};

/** The latest completed course with at least one unstarted course after it. */
export function checkableCourse<C extends CheckCourse>(courses: C[]): C | null {
  const ordered = courses.toSorted((a, b) => a.position - b.position);
  for (let i = ordered.length - 1; i >= 0; i--) {
    const course = ordered[i]!;
    if (course.completedAt === null) continue;
    return ordered.slice(i + 1).some((c) => !isStarted(c)) ? course : null;
  }
  return null;
}

export function decidePlanCheck<R extends CheckReplan>(input: {
  drafted: boolean;
  companion: boolean;
  courses: CheckCourse[];
  replans: R[];
}): PlanCheckState<R> {
  const none: PlanCheckState<R> = { open: [], offer: null, decided: null };
  if (!input.drafted || input.companion) return none;

  const open = input.replans.filter((r) => OPEN.has(r.status));
  const course = checkableCourse(input.courses);
  if (!course) return { ...none, open };

  const latest = input.replans.find((r) => r.afterCourseId === course.id);
  if (latest === undefined || latest.status === "failed") {
    return { open, offer: { course, lastError: latest?.error ?? null }, decided: null };
  }
  if (latest.status === "accepted" || latest.status === "dismissed") {
    return { open, offer: null, decided: { position: course.position, status: latest.status } };
  }
  return { open, offer: null, decided: null };
}
