// Spaced-review scheduling: a thin wrapper around ts-fsrs (FSRS-6). The only module that imports
// the library, so a different scheduler is a one-file change.
//
// Library choices (ts-fsrs 6.x):
//   - FSRS-6 explicitly: the v6 default is FSRS-7, which needs a second stability column.
//   - Short-term steps off: every rating yields a whole-day interval (reviews are daily, never
//     minutes), so a card never sits in the learning or relearning states. A miss on a review
//     card counts a lapse and comes back after about a day.
//   - Fuzz off: schedules are deterministic, which keeps tests and the smoke clock exact.
//
// Pure: no database, no clock. Callers pass `now`.
import { DefaultScheduler, Rating } from "ts-fsrs";
import type { FsrsParams } from "@/config";
import { localDayKey } from "@/server/progress/evidence";
import { atLeast } from "@/server/progress/rules";

export type ReviewRating = "again" | "hard" | "good" | "easy";

/** What is stored in concept_mastery for an enrolled concept. */
export type ScheduleState = {
  stability: number;
  difficulty: number;
  dueAt: Date;
  /** 0 new, 1 learning, 2 review, 3 relearning (concept_mastery.fsrs_state). */
  fsrsState: number;
  lapses: number;
  reps: number;
  /** When the card was last reviewed; null only for a card never reviewed. */
  lastReviewedAt: Date | null;
};

export type ScheduleResult = Omit<ScheduleState, "lastReviewedAt">;

const MS_PER_DAY = 86_400_000;

/** Score bands, lowest first. A score on a boundary takes the higher rating. */
const RATING_BOUNDS: { min: number; rating: ReviewRating }[] = [
  { min: 0.9, rating: "easy" },
  { min: 0.7, rating: "good" },
  { min: 0.5, rating: "hard" },
];

/** below 0.5 Again, 0.5 to below 0.7 Hard, 0.7 to below 0.9 Good, 0.9 and up Easy. */
export function ratingFromScore(score: number): ReviewRating {
  for (const { min, rating } of RATING_BOUNDS) {
    if (atLeast(score, min)) return rating;
  }
  return "again";
}

const GRADE = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
} as const;

type Scheduler = Awaited<ReturnType<typeof DefaultScheduler<"FSRS-6">>>;

const schedulers = new Map<string, Promise<Scheduler>>();

/** One scheduler per parameter set; creating one is async but reviewing is synchronous. */
function schedulerFor(params: FsrsParams): Promise<Scheduler> {
  const key = `${params.requestRetention}:${params.maximumIntervalDays}`;
  let scheduler = schedulers.get(key);
  if (!scheduler) {
    scheduler = DefaultScheduler({
      version: "FSRS-6",
      desiredRetention: params.requestRetention,
      maximumInterval: params.maximumIntervalDays,
      enableShortTerm: false,
      enableFuzz: false,
    });
    schedulers.set(key, scheduler);
  }
  return scheduler;
}

/** ts-fsrs validates the status string against the numeric state; relearning is never produced. */
const statusFor = (fsrsState: number) =>
  fsrsState === 0 ? "new" : fsrsState === 1 ? "learning" : "review";

type LibraryState = 0 | 1 | 2 | 3;
/** The stored smallint is constrained to 0..3 by a CHECK; anything else is treated as a review card. */
const libraryState = (fsrsState: number): LibraryState =>
  fsrsState === 0 || fsrsState === 1 || fsrsState === 3 ? fsrsState : 2;

function toResult(card: {
  stability: number;
  difficulty: number;
  dueAt: Date;
  state: number;
  lapses: number;
  reps: number;
}): ScheduleResult {
  return {
    stability: card.stability,
    difficulty: card.difficulty,
    dueAt: card.dueAt,
    fsrsState: card.state,
    lapses: card.lapses,
    reps: card.reps,
  };
}

/** First schedule for a concept whose module was just mastered, seeded from its score. */
export async function enrollConcept(
  score: number,
  now: Date,
  params: FsrsParams,
): Promise<ScheduleResult> {
  const scheduler = await schedulerFor(params);
  const { card } = scheduler.review({
    card: scheduler.newCard({ now }),
    grade: GRADE[ratingFromScore(score)],
    now,
  });
  return toResult(card);
}

/** The next schedule after a review answer scoring `score` at `now`. */
export async function scheduleReview(
  state: ScheduleState,
  score: number,
  now: Date,
  params: FsrsParams,
): Promise<ScheduleResult> {
  const scheduler = await schedulerFor(params);
  const lastReviewedAt = state.lastReviewedAt ?? now;
  const { card } = scheduler.review({
    card: {
      // The library keys cards by id; ours are keyed by the row, so a constant is enough here.
      cardId: "concept",
      stability: state.stability,
      difficulty: state.difficulty,
      state: libraryState(state.fsrsState),
      scheduleStatus: statusFor(state.fsrsState),
      dueAt: state.dueAt,
      lastReviewAt: lastReviewedAt,
      reps: state.reps,
      lapses: state.lapses,
      scheduledDays: Math.max(
        0,
        Math.round((state.dueAt.getTime() - lastReviewedAt.getTime()) / MS_PER_DAY),
      ),
      learningStep: 0,
    },
    grade: GRADE[ratingFromScore(score)],
    now,
  });
  return toResult(card);
}

// ─── Local days ───────────────────────────────────────────────────────────────

const MS_PER_HOUR = 3_600_000;

/**
 * The first instant of the next local day in `timezone`. Found by bisection on the local date,
 * so daylight saving days of 23 or 25 hours need no special case.
 */
export function startOfNextLocalDay(now: Date, timezone: string): Date {
  const today = localDayKey(now, timezone);
  let low = now.getTime();
  let high = low + 26 * MS_PER_HOUR; // longer than any local day
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (localDayKey(new Date(mid), timezone) === today) low = mid;
    else high = mid;
  }
  return new Date(high);
}

/** The first instant of the current local day in `timezone`. */
export function startOfLocalDay(now: Date, timezone: string): Date {
  const today = localDayKey(now, timezone);
  let high = now.getTime();
  let low = high - 26 * MS_PER_HOUR; // longer than any local day
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (localDayKey(new Date(mid), timezone) === today) high = mid;
    else low = mid;
  }
  return new Date(high);
}

/** "Due today": due by the end of the current local day, so an evening due date shows in the morning. */
export function isDueToday(dueAt: Date, now: Date, timezone: string): boolean {
  return dueAt.getTime() < startOfNextLocalDay(now, timezone).getTime();
}

/** Whole local days from `earlier` to `later` (negative if `later` is before `earlier`). */
export function localDaysBetween(earlier: Date, later: Date, timezone: string): number {
  const a = Date.parse(`${localDayKey(earlier, timezone)}T00:00:00Z`);
  const b = Date.parse(`${localDayKey(later, timezone)}T00:00:00Z`);
  return Math.round((b - a) / MS_PER_DAY);
}
