// Pure helpers for auto-drafted programs: the intake shape and its limits, the draft statuses, and
// the finish estimate. No database, no model. The draft itself is `ProgramDraft` from "contracts".

export const INTAKE_KNOWS_MAX_LENGTH = 600;
export const INTAKE_PURPOSE_NOTE_MAX_LENGTH = 200;
export const INTAKE_PURPOSES = ["job", "project", "curiosity", "other"] as const;
export type IntakePurpose = (typeof INTAKE_PURPOSES)[number];
export const INTAKE_HOURS_PER_WEEK_MAX = 60;
export const REDRAFT_INSTRUCTION_MAX_LENGTH = 500;

/** The three optional intake answers. Every field may be missing. */
export type DraftIntake = {
  /** What the learner already knows about the subject. */
  knows?: string;
  purpose?: IntakePurpose;
  purposeNote?: string;
  hoursPerWeek?: number;
};

/** A course redraft in flight or failed. `index` is the 0-based course index in the draft. */
export type DraftRedraft = {
  index: number;
  status: "running" | "failed";
  instruction?: string;
  error?: string;
};

export const DRAFT_STATUSES = [
  "queued",
  "researching",
  "drafting",
  "ready",
  "failed",
  "accepted",
  "discarded",
] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

/** Drafts whose job is still running or waiting. At most MAX_ACTIVE_DRAFTS exist at once. */
export const ACTIVE_DRAFT_STATUSES = ["queued", "researching", "drafting"] as const;
export const MAX_ACTIVE_DRAFTS = 2;

export const REPLAN_STATUSES = [
  "queued",
  "running",
  "ready",
  "failed",
  "accepted",
  "dismissed",
] as const;
export type ReplanStatus = (typeof REPLAN_STATUSES)[number];

export const isActiveDraftStatus = (status: DraftStatus): boolean =>
  (ACTIVE_DRAFT_STATUSES as readonly string[]).includes(status);

/** "About N weeks" at the learner's pace, at least 1. Null without a usable pace. */
export function weeksEstimate(
  totalHours: number,
  hoursPerWeek: number | null | undefined,
): number | null {
  if (!hoursPerWeek || hoursPerWeek <= 0 || totalHours <= 0) return null;
  return Math.max(1, Math.ceil(totalHours / hoursPerWeek));
}
