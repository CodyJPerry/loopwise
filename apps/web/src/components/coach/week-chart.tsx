import { barPercent, barScale, dayBarLabel, hoursLabel, weekSummary } from "@/lib/week-chart";
import { cn } from "@/lib/utils";
import type { WeeklyStudy } from "@/server/services/study";

const DAY_NAME: Record<string, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

type WeekChartProps = {
  study: WeeklyStudy;
  /**
   * panel: the dark "This week" card in the Today side column. card: the wider white version on
   * Progress, with minutes over each bar and a dashed line at the daily pace the goal needs.
   */
  tone?: "panel" | "card";
  /** The heading level and id, so the card can label its own section. */
  headingId: string;
  className?: string;
};

/**
 * Study time this week, Monday to Sunday, against the weekly goal. The minutes are estimated from
 * answer timestamps, and the card says so. The day list under the bars is the readable version;
 * the bars themselves are decoration over it.
 */
export function WeekChart({ study, tone = "panel", headingId, className }: WeekChartProps) {
  const panel = tone === "panel";
  const dailyGoal = study.goalMinutes / 7;
  const scale = barScale(
    study.days.map((d) => d.minutes),
    panel ? 0 : dailyGoal,
  );
  const goalLine = barPercent(dailyGoal, scale);

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex flex-col gap-3.5 rounded-2xl p-[1.375rem]",
        panel ? "bg-ink-panel text-ink-panel-foreground" : "border border-border bg-card sm:p-6",
        className,
      )}
    >
      <h2
        id={headingId}
        className={cn(
          "text-[0.8125rem] font-medium",
          panel ? "text-ink-panel-muted" : "font-semibold text-muted-foreground",
        )}
      >
        This week
      </h2>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[2.5rem] leading-none font-extrabold tracking-[-0.03em] tabular-nums">
          {hoursLabel(study.totalMinutes)}
        </span>
        <span className={cn("text-sm", panel ? "text-ink-panel-muted" : "text-muted-foreground")}>
          of a {hoursLabel(study.goalHours * 60)} goal
        </span>
        <span className="sr-only">. {weekSummary(study.totalMinutes, study.goalHours)}.</span>
      </p>

      <div aria-hidden className={cn("relative flex items-end gap-2", panel ? "h-20" : "h-40")}>
        {panel ? null : (
          <span
            className="absolute inset-x-0 border-t border-dashed border-ink-muted/60"
            style={{ bottom: `${goalLine}%` }}
          />
        )}
        {study.days.map((day) => (
          <span key={day.key} className="relative flex h-full flex-1 flex-col justify-end">
            {!panel && day.minutes > 0 ? (
              <span className="mb-1 text-center text-[0.6875rem] font-semibold text-muted-foreground tabular-nums">
                {day.minutes}
              </span>
            ) : null}
            <span
              className={cn(
                "w-full rounded-md",
                panel
                  ? day.isToday
                    ? "bg-ink-panel-accent"
                    : "bg-ink-panel-track"
                  : day.isToday
                    ? "bg-primary"
                    : "bg-teal-mid",
              )}
              style={{ height: `${Math.max(barPercent(day.minutes, scale), panel ? 5 : 2)}%` }}
            />
          </span>
        ))}
      </div>
      <ol className="-mt-1.5 flex gap-2">
        {study.days.map((day) => (
          <li
            key={day.key}
            className={cn(
              "flex-1 text-center text-[0.6875rem]",
              panel ? "text-ink-panel-muted" : "text-muted-foreground",
              day.isToday &&
                (panel ? "font-bold text-ink-panel-foreground" : "font-bold text-foreground"),
            )}
          >
            <span aria-hidden>{panel ? day.label.charAt(0) : day.label}</span>
            <span className="sr-only">
              {dayBarLabel(DAY_NAME[day.label] ?? day.label, day.minutes)}
              {day.isToday ? " (today)" : ""}
            </span>
          </li>
        ))}
      </ol>

      <p className={cn("text-xs", panel ? "text-ink-panel-muted" : "text-muted-foreground")}>
        Estimated from your answers.
        {panel
          ? null
          : ` The dashed line is the daily pace for a ${hoursLabel(study.goalHours * 60)} week.`}
      </p>
    </section>
  );
}
