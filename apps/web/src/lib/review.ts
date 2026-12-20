// Client-safe wording and binning for spaced review: the home panel, the session summary and the
// mastery heatmap. Pure functions; days are counted in the learner's timezone (LOOPWISE_TIMEZONE),
// which the server passes in, so "tomorrow" means the same thing on the page as in the scheduler.
import { plural } from "@/lib/format";
import { PASSING_SCORE, percent } from "@/lib/quiz";

const DAY_MS = 86_400_000;
/** Absorbs float noise at the bin edges (0.7 stored as 0.69999...). */
const EPSILON = 1e-9;

/** Whole days since an arbitrary epoch for the calendar date `date` falls on in `timeZone`. */
export function localDayNumber(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Math.round(Date.UTC(get("year"), get("month") - 1, get("day")) / DAY_MS);
}

/** Calendar days from `now` to `then` in `timeZone`: 0 today, 1 tomorrow, -2 two days ago. */
export const localDaysBetween = (now: Date, then: Date, timeZone: string): number =>
  localDayNumber(then, timeZone) - localDayNumber(now, timeZone);

/** 9 -> "about 9 minutes". Never "about 0 minutes". */
export function minutesLabel(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes));
  return `about ${plural(rounded, "minute")}`;
}

/** "6 concepts due today, about 9 minutes". */
export function dueHeadline(dueCount: number, minutes: number): string {
  return `${plural(dueCount, "concept")} due today, ${minutesLabel(minutes)}`;
}

/** "2 overdue, 1 needs work", or null when there is no debt. */
export function debtLine(debt: { overdue: number; needsWork: number }): string | null {
  const parts = [
    debt.overdue > 0 ? `${debt.overdue} overdue` : null,
    debt.needsWork > 0 ? `${debt.needsWork} needs work` : null,
  ].filter((p) => p !== null);
  return parts.length ? parts.join(", ") : null;
}

/** "tomorrow", "Tuesday" (within a week), else "Jan 6". For "Nothing due. Next review Tuesday". */
export function nextReviewDay(next: Date, now: Date, timeZone: string): string {
  const days = localDaysBetween(now, next, timeZone);
  if (days <= 0) return "later today";
  if (days === 1) return "tomorrow";
  if (days < 7) return new Intl.DateTimeFormat("en", { timeZone, weekday: "long" }).format(next);
  return new Intl.DateTimeFormat("en", { timeZone, month: "short", day: "numeric" }).format(next);
}

/** Whole days to the next review -> "tomorrow", "in 6 days", "in about 2 months". */
export function intervalLabel(days: number): string {
  if (days <= 0) return "later today";
  if (days === 1) return "tomorrow";
  if (days < 45) return `in ${days} days`;
  const months = Math.round(days / 30);
  if (months < 12) return `in about ${plural(months, "month")}`;
  return "in about a year";
}

// ─── Heatmap ─────────────────────────────────────────────────────────────────

/**
 * Score bins for the sequential ramp, light (weak) to dark (strong). The edges sit on the rules
 * the learner meets elsewhere: 0.5 (the most a partial answer earns), PASSING_SCORE (0.7) and the
 * mastery threshold (0.8).
 */
export const SCORE_STEPS = [
  { step: 1, min: 0, label: "Below 50%" },
  { step: 2, min: 0.5, label: "50 to 69%" },
  { step: 3, min: PASSING_SCORE, label: "70 to 79%" },
  { step: 4, min: 0.8, label: "80 to 89%" },
  { step: 5, min: 0.9, label: "90% and up" },
] as const;

export type ScoreStep = (typeof SCORE_STEPS)[number]["step"];

/** The ramp step for a score; null (never answered) gets the hatched cell instead. */
export function scoreStep(score: number | null): ScoreStep | null {
  if (score === null) return null;
  let step: ScoreStep = 1;
  for (const s of SCORE_STEPS) if (score + EPSILON >= s.min) step = s.step;
  return step;
}

/** Compact staleness for a cell corner: "today", "3d", "5w", "4mo". */
export function ageLabel(days: number | null): string | null {
  if (days === null) return null;
  if (days <= 0) return "today";
  if (days < 14) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 30)}mo`;
}

function agoPhrase(days: number): string {
  if (days <= 0) return "answered today";
  if (days === 1) return "answered yesterday";
  return `answered ${days} days ago`;
}

function duePhrase(days: number): string {
  if (days < 0) return `overdue by ${plural(-days, "day")}`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days`;
}

export type HeatmapCellFacts = {
  name: string;
  score: number | null;
  daysSinceAnswer: number | null;
  dueAt: Date | null;
  enrolled: boolean;
  needsWork: boolean;
};

/** "Closures, score 82%, answered 12 days ago, due in 3 days". Every cell's accessible name. */
export function heatmapCellLabel(cell: HeatmapCellFacts, now: Date, timeZone: string): string {
  const parts = [cell.name];
  if (cell.score === null) parts.push("not answered yet");
  else {
    parts.push(`score ${percent(cell.score)}%`);
    if (cell.daysSinceAnswer !== null) parts.push(agoPhrase(cell.daysSinceAnswer));
  }
  if (cell.enrolled && cell.dueAt)
    parts.push(duePhrase(localDaysBetween(now, cell.dueAt, timeZone)));
  if (cell.needsWork) parts.push("needs work");
  return parts.join(", ");
}

// ─── Links ───────────────────────────────────────────────────────────────────

/** `/review`, `/review?topic=<id>` or `/review?session=<id>`. */
export function reviewHref(opts: { topicId?: string | null; sessionId?: string } = {}): string {
  if (opts.sessionId) return `/review?session=${opts.sessionId}`;
  if (opts.topicId) return `/review?topic=${opts.topicId}`;
  return "/review";
}

/** Where a module's refresher block sits. */
export const refresherHref = (topicId: string, moduleId: string): string =>
  `/topics/${topicId}/modules/${moduleId}#refresher`;
