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
  /** Null for course 1. */
  previous: { position: number; title: string; completedAt: Date | null } | null;
  /** From the course topic's latest path; null when there is no topic or no path yet. */
  topicProgress: { moduleCount: number; masteredCount: number } | null;
};

/**
 * - completed: `completedAt` is set (sticky, even if the topic is gone or progress says otherwise),
 *   or the topic's path has modules and every one is mastered;
 * - locked: the previous course is not completed, with the reason "Finish Course {n}: {title} first.";
 * - ready: unlocked and no topic yet;
 * - in-progress: unlocked, has a topic, not completed.
 */
export function decideCourseState(i: CourseGateInput): { state: CourseState; reasons: string[] } {
  const p = i.topicProgress;
  const fullyMastered = p !== null && p.moduleCount > 0 && p.masteredCount === p.moduleCount;
  if (i.completedAt !== null || fullyMastered) return { state: "completed", reasons: [] };

  if (i.previous !== null && i.previous.completedAt === null) {
    return {
      state: "locked",
      reasons: [`Finish Course ${i.previous.position}: ${i.previous.title} first.`],
    };
  }
  return { state: i.topicId === null ? "ready" : "in-progress", reasons: [] };
}
