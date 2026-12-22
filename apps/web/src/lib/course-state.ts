// Course gates for programs, pure: what state is a course in, and why. Mirrors the module gate:
// course 1 is open, course N opens when course N-1 is completed, and completion is sticky.
// Courses are numbered from 1.

export const MAX_COURSES = 30;
export const TITLE_MAX_LENGTH = 200;
export const GOAL_MAX_LENGTH = 1000;

export const PROGRAM_DEPTHS = ["overview", "working", "deep"] as const;
export type ProgramDepth = (typeof PROGRAM_DEPTHS)[number];

/** Informational for now (labels); an hours-based plan comes in a later milestone. */
export const PROGRAM_DEPTH_HOURS: Record<ProgramDepth, number> = {
  overview: 10,
  working: 40,
  deep: 100,
};

/** The depth of the ordinary topic a course becomes. */
export function topicDepthFor(depth: ProgramDepth): "skim" | "learn" | "master" {
  switch (depth) {
    case "overview":
      return "skim";
    case "working":
      return "learn";
    case "deep":
      return "master";
  }
}

export type CourseState = "locked" | "ready" | "in-progress" | "completed";

export type CourseGateInput = {
  position: number;
  title: string;
  completedAt: Date | null;
  topicId: string | null;
  /** Null for course 1. `topicId` is read only by the companion rule. */
  previous: {
    position: number;
    title: string;
    completedAt: Date | null;
    topicId?: string | null;
  } | null;
  /** From the course topic's latest path; null when there is no topic or no path yet. */
  topicProgress: { moduleCount: number; masteredCount: number } | null;
  /** Set only for a section of a companion program; absent or null for ordinary courses. */
  companion?: { lessonCount: number; watchedCount: number } | null;
  /**
   * The course project of an ordinary program. When set with `required: true`, finishing the
   * course also needs a Met review. Absent or null keeps the older rule (mastery alone), which is
   * what companions and the gate's older callers rely on.
   */
  project?: CourseProjectGate | null;
};

export type CourseProjectGate = {
  required: boolean;
  /** A Met review exists (sticky). */
  met: boolean;
  requiredMet: number;
  requiredTotal: number;
  /** A ready brief exists. */
  hasBrief: boolean;
  kind: "course" | "capstone";
};

/** Why a fully mastered course is not finished yet, shown on the course card. */
export function projectGateReason(project: CourseProjectGate): string {
  if (!project.hasBrief) return "Get your project brief to finish this course.";
  const label = project.kind === "capstone" ? "capstone project" : "course project";
  return `Finish the ${label}: ${project.requiredMet} of ${project.requiredTotal} required stories met.`;
}

/**
 * - completed: `completedAt` is set (sticky, even if the topic is gone or progress says otherwise),
 *   or the topic's path has modules and every one is mastered. When the course has a required
 *   project (`project`), that also needs a Met review: a fully mastered course without one stays
 *   in-progress with the reason from `projectGateReason`, and a course with no topic completes on
 *   a Met review alone;
 * - locked: the previous course is not completed, with the reason "Finish Course {n}: {title} first.";
 * - ready: unlocked and no topic yet;
 * - in-progress: unlocked, has a topic, not completed.
 */
export function decideCourseState(i: CourseGateInput): { state: CourseState; reasons: string[] } {
  const p = i.topicProgress;
  const fullyMastered = p !== null && p.moduleCount > 0 && p.masteredCount === p.moduleCount;
  if (i.completedAt !== null) return { state: "completed", reasons: [] };

  const project = !i.companion && i.project?.required ? i.project : null;
  if (project === null) {
    if (fullyMastered) return { state: "completed", reasons: [] };
  } else {
    const readingDone = i.topicId === null || fullyMastered;
    if (readingDone && project.met) return { state: "completed", reasons: [] };
    if (fullyMastered) return { state: "in-progress", reasons: [projectGateReason(project)] };
  }

  if (i.companion) return decideCompanionCourse(i, i.companion);

  if (i.previous !== null && i.previous.completedAt === null) {
    return {
      state: "locked",
      reasons: [`Finish Course ${i.previous.position}: ${i.previous.title} first.`],
    };
  }
  return { state: i.topicId === null ? "ready" : "in-progress", reasons: [] };
}

/**
 * A section of a companion program. Two things lock it, and only while it has not started (a
 * started course is never locked):
 * - the previous section has no topic and is not completed, which keeps the started-prefix rule
 *   that `updatePlannedCourses` relies on (it replaces "previous completed" for companions);
 * - lessons in this section are not all watched.
 */
function decideCompanionCourse(
  i: CourseGateInput,
  companion: { lessonCount: number; watchedCount: number },
): { state: CourseState; reasons: string[] } {
  if (i.topicId !== null) return { state: "in-progress", reasons: [] };

  const previous = i.previous;
  const needsPrevious = previous !== null && previous.completedAt === null && !previous.topicId;
  const remaining = companion.lessonCount - companion.watchedCount;
  const lessons = `${remaining} remaining ${remaining === 1 ? "lesson" : "lessons"}`;
  const reasons: string[] = [];
  if (needsPrevious && remaining > 0) {
    // One sentence when both apply, so the owner does not read two "first" instructions.
    reasons.push(
      `Start Section ${previous.position}: ${previous.title} first, then watch the ${lessons} here.`,
    );
  } else if (needsPrevious) {
    reasons.push(`Start Section ${previous.position}: ${previous.title} first.`);
  } else if (remaining > 0) {
    reasons.push(`Watch the ${lessons} in this section first.`);
  }
  return reasons.length > 0 ? { state: "locked", reasons } : { state: "ready", reasons: [] };
}
