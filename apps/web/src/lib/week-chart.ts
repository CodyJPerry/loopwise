// Labels and bar geometry for the weekly study chart on Today and Progress. Pure: the minutes
// come from getWeeklyStudy, which estimates them from answer timestamps.

/** A floor for the bar scale, so one short sitting does not fill the chart to the top. */
export const MIN_SCALE_MINUTES = 60;

/** "40 min" under an hour, else hours to one decimal ("2.5 h", "4 h"). */
export function hoursLabel(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  if (whole < 60) return `${whole} min`;
  const hours = Math.round(whole / 6) / 10;
  return `${Number.isInteger(hours) ? hours.toFixed(0) : hours.toFixed(1)} h`;
}

/** The minutes that map to a full-height bar: the busiest day or the daily goal, whichever is more. */
export function barScale(dayMinutes: number[], dailyGoalMinutes = 0): number {
  return Math.max(MIN_SCALE_MINUTES, dailyGoalMinutes, ...dayMinutes);
}

/** Bar height as a percentage of the chart. A day with any study shows at least a sliver. */
export function barPercent(minutes: number, scale: number): number {
  if (minutes <= 0 || scale <= 0) return 0;
  return Math.min(100, Math.max(4, (minutes / scale) * 100));
}

/** "2.5 h of a 4 h goal": the week so far against the weekly goal. */
export function weekSummary(totalMinutes: number, goalHours: number): string {
  return `${hoursLabel(totalMinutes)} of a ${hoursLabel(goalHours * 60)} goal`;
}

/** The readable line for one day: "Tuesday, 35 min" or "Tuesday, no study". */
export function dayBarLabel(day: string, minutes: number): string {
  return `${day}, ${minutes > 0 ? hoursLabel(minutes) : "no study"}`;
}
