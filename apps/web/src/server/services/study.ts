// Weekly study time for the Today and Progress pages, estimated from answer timestamps (see
// lib/study-time.ts). Reads `attempts.created_at` only: no timer and no table of its own.
import { gte } from "drizzle-orm";
import { getConfig } from "@/config";
import { db as defaultDb, type Db } from "@/server/db/client";
import { attempts } from "@/server/db/schema";
import { studyMinutesByDay, weekDays, type WeekDay } from "@/lib/study-time";

const DAY_MS = 86_400_000;
// Enough to include a sitting that began the evening before Monday.
const LOOKBACK_DAYS = 8;

export type StudyDay = WeekDay & { minutes: number };

export type WeeklyStudy = {
  /** Monday to Sunday, whole minutes each. */
  days: StudyDay[];
  totalMinutes: number;
  goalMinutes: number;
  goalHours: number;
  /** Always true: the numbers are estimates, and the UI says "estimated from your answers". */
  estimated: true;
};

export async function getWeeklyStudy(
  options: { clock?: () => Date } = {},
  db: Db = defaultDb,
): Promise<WeeklyStudy> {
  const now = (options.clock ?? (() => new Date()))();
  const { timezone, study } = getConfig();

  const rows = await db
    .select({ createdAt: attempts.createdAt })
    .from(attempts)
    .where(gte(attempts.createdAt, new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS)));
  const byDay = studyMinutesByDay(
    rows.map((r) => r.createdAt),
    { gapMinutes: study.gapMinutes, leadInMinutes: study.leadInMinutes },
    timezone,
  );

  const days = weekDays(now, timezone).map((day) => ({
    ...day,
    minutes: Math.round(byDay.get(day.key) ?? 0),
  }));
  return {
    days,
    totalMinutes: days.reduce((sum, d) => sum + d.minutes, 0),
    goalMinutes: Math.round(study.weeklyGoalHours * 60),
    goalHours: study.weeklyGoalHours,
    estimated: true,
  };
}
