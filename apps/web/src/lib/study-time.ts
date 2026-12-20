// Study time without a timer. Every answer carries a timestamp, so time is estimated from them:
// answers closer together than `gapMinutes` belong to one sitting, each gap inside a sitting
// counts in full, and each sitting adds a fixed lead-in for the reading before its first answer.
// A long gap (a break, another day) starts a new sitting and counts for nothing. It is an
// estimate and the UI says so. Pure: the timezone and options are passed in.
import { localDayNumber } from "@/lib/review";

export type StudyTimeOptions = { gapMinutes: number; leadInMinutes: number };

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** One slice of study time, credited to the answer that ended it. */
type Slice = { at: Date; minutes: number };

function slices(timestamps: Date[], opts: StudyTimeOptions): Slice[] {
  const sorted = timestamps.toSorted((a, b) => a.getTime() - b.getTime());
  const out: Slice[] = [];
  let previous: Date | null = null;
  for (const at of sorted) {
    if (previous === null) {
      out.push({ at, minutes: opts.leadInMinutes });
    } else {
      const gapMinutes = (at.getTime() - previous.getTime()) / MINUTE_MS;
      out.push({
        at,
        // Inside a sitting the gap counts; past the limit a new sitting begins with a lead-in.
        minutes: gapMinutes > opts.gapMinutes ? opts.leadInMinutes : gapMinutes,
      });
    }
    previous = at;
  }
  return out;
}

/** Estimated minutes for these answer times: one answer equals the lead-in. */
export function studyMinutes(timestamps: Date[], opts: StudyTimeOptions): number {
  return slices(timestamps, opts).reduce((sum, s) => sum + s.minutes, 0);
}

/** "2026-12-14": the local calendar date of an instant in `timeZone`. */
export function localDayKey(date: Date, timeZone: string): string {
  return dayKeyFromNumber(localDayNumber(date, timeZone));
}

const dayKeyFromNumber = (dayNumber: number): string =>
  new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);

/**
 * Estimated minutes per local calendar day. A gap or lead-in is credited to the day of the answer
 * that ended it, so a sitting that crosses local midnight splits there.
 */
export function studyMinutesByDay(
  timestamps: Date[],
  opts: StudyTimeOptions,
  timeZone: string,
): Map<string, number> {
  const byDay = new Map<string, number>();
  for (const slice of slices(timestamps, opts)) {
    const key = localDayKey(slice.at, timeZone);
    byDay.set(key, (byDay.get(key) ?? 0) + slice.minutes);
  }
  return byDay;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export type WeekDay = { key: string; label: (typeof WEEKDAYS)[number]; isToday: boolean };

/** The seven local days of the week containing `now`, Monday first. */
export function weekDays(now: Date, timeZone: string): WeekDay[] {
  const today = localDayNumber(now, timeZone);
  // Day number 0 is 1970-01-01, a Thursday; getUTCDay() maps Sunday to 0.
  const sinceMonday = (new Date(today * DAY_MS).getUTCDay() + 6) % 7;
  return WEEKDAYS.map((label, i) => {
    const dayNumber = today - sinceMonday + i;
    return { key: dayKeyFromNumber(dayNumber), label, isToday: dayNumber === today };
  });
}
