// Copy and colours shared by every project surface (project page, topic card). Plain module, so
// both server and client components can import it.
import type { ProjectDifficulty, ProjectKind, ProjectState, StoryStatus } from "@/lib/project-view";

export const DIFFICULTY_LABEL: Record<ProjectDifficulty, string> = {
  newbie: "Newbie",
  junior: "Junior",
  intermediate: "Intermediate",
  advanced: "Advanced",
  guru: "Guru",
};

/** Existing status tokens, coolest to hottest; the label and pip count carry the level too. */
export const DIFFICULTY_TONE: Record<ProjectDifficulty, string> = {
  newbie: "bg-teal-mid",
  junior: "bg-status-ready",
  intermediate: "bg-status-busy",
  advanced: "bg-status-action",
  guru: "bg-status-failed",
};

export const PROJECT_STATE_LABEL: Record<ProjectState, string> = {
  "no-brief": "No brief",
  generating: "Writing the brief",
  "brief-failed": "Brief could not be written",
  "brief-ready": "Brief ready",
  "in-review": "In review",
  "review-failed": "Review could not finish",
  "not-yet": "Not Yet",
  met: "Met",
};

export const PROJECT_STATE_TONE: Record<ProjectState, string> = {
  "no-brief": "bg-muted text-muted-foreground",
  generating: "bg-status-busy/15 text-foreground",
  "brief-failed": "bg-destructive/10 text-destructive",
  "brief-ready": "bg-teal-soft text-teal-ink",
  "in-review": "bg-status-busy/15 text-foreground",
  "review-failed": "bg-destructive/10 text-destructive",
  "not-yet": "bg-status-action/15 text-foreground",
  met: "bg-primary text-primary-foreground",
};

export const STORY_TONE: Record<StoryStatus, string> = {
  met: "bg-primary text-primary-foreground",
  partly: "bg-status-busy/15 text-foreground",
  not_yet: "bg-status-action/15 text-foreground",
  cannot_tell: "bg-muted text-muted-foreground",
};

export const kindLabel = (kind: ProjectKind) =>
  kind === "capstone" ? "Capstone project" : "Course project";

/** Header labels for a project page: the breadcrumb leaf and the eyebrow. */
export function projectPageLabels(view: {
  kind: ProjectKind;
  companionFinal: boolean;
  coursePosition: number;
  courseTitle: string;
  programTitle: string;
}): { crumb: string; eyebrow: string } {
  if (view.companionFinal) {
    return { crumb: "Final project", eyebrow: `Final project: ${view.programTitle}` };
  }
  return {
    crumb: `Course ${view.coursePosition} project`,
    eyebrow: `${kindLabel(view.kind)}, course ${view.coursePosition}: ${view.courseTitle}`,
  };
}

/** "Met: all required stories" or "Not Yet: 2 of 3 required stories met". */
export function verdictText(verdict: "met" | "not_yet", met: number, total: number): string {
  return verdict === "met"
    ? "Met: all required stories"
    : `Not Yet: ${met} of ${total} required stories met`;
}
