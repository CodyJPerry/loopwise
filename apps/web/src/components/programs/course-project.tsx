import Link from "next/link";
import { ArrowRight, Hammer, Trophy } from "lucide-react";
import { DifficultyBadge } from "@/components/projects/difficulty-badge";
import {
  PROJECT_STATE_LABEL,
  PROJECT_STATE_TONE,
  kindLabel,
} from "@/components/projects/project-labels";
import type { ProjectSummary } from "@/lib/project-view";
import { cn } from "@/lib/utils";

/** "2 of 4 required stories met" once a review has counted them. */
export function storiesLine(p: Pick<ProjectSummary, "state" | "requiredMet" | "requiredTotal">) {
  if (p.requiredTotal === 0 || (p.state !== "not-yet" && p.state !== "met")) return null;
  return `${p.requiredMet} of ${p.requiredTotal} required stories met`;
}

/** What the link says: the next thing to do on the project page. */
export function projectLinkLabel(p: Pick<ProjectSummary, "state" | "unviewedReview">): string {
  if (p.unviewedReview) return "Open review";
  switch (p.state) {
    case "no-brief":
      return "Get the brief";
    case "not-yet":
      return "Improve solution";
    case "brief-failed":
    case "review-failed":
      return "Try again";
    default:
      return "Open project";
  }
}

/** "Final project" for a companion's one project, else the kind's label. */
export const projectKindLabel = (p: Pick<ProjectSummary, "kind" | "companionFinal">): string =>
  p.companionFinal ? "Final project" : kindLabel(p.kind);

/**
 * A course card's project: the kind ("Capstone project" is highlighted), the brief title,
 * difficulty, status and a link to the project page. On a locked course it shows what is coming,
 * with no link: the project opens with the course.
 */
export function CourseProject({
  project,
  position,
  locked = false,
  showKind = true,
  className,
}: {
  project: ProjectSummary;
  position: number;
  locked?: boolean;
  /** False where a heading and icon already name the kind (the companion Final project row). */
  showKind?: boolean;
  className?: string;
}) {
  const capstone = project.kind === "capstone";
  const Icon = capstone ? Trophy : Hammer;
  // A companion's final project waits on its own reason ("Start Section 4: X first."), not a lock.
  const lockedReason = project.companionFinal ? project.lockedReason : null;
  const closed = locked || lockedReason !== null;
  const stories = storiesLine(project);
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-lg px-3.5 py-3 sm:flex-row sm:items-center sm:gap-4",
        capstone ? "bg-card ring-2 ring-primary/45" : "bg-muted/60",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {showKind ? (
          <span
            aria-hidden
            className={cn(
              "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full",
              capstone ? "bg-primary text-primary-foreground" : "bg-card text-primary",
            )}
          >
            <Icon className="size-4" />
          </span>
        ) : null}
        <div className="min-w-0 space-y-1">
          {showKind ? (
            <p
              className={cn(
                "text-xs font-bold",
                capstone ? "tracking-[0.04em] text-primary uppercase" : "text-ink-muted",
              )}
            >
              {projectKindLabel(project)}
            </p>
          ) : null}
          {project.title ? (
            <p className="text-[0.9375rem] leading-snug font-bold text-balance">{project.title}</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {project.difficulty ? <DifficultyBadge difficulty={project.difficulty} /> : null}
            {closed ? null : (
              <span
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs font-semibold",
                  PROJECT_STATE_TONE[project.state],
                )}
              >
                {PROJECT_STATE_LABEL[project.state]}
              </span>
            )}
            {project.unviewedReview && !closed ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                <span aria-hidden className="size-1.5 rounded-full bg-primary" />
                Review ready
              </span>
            ) : null}
            {stories && !closed ? (
              <span className="text-xs text-muted-foreground">{stories}</span>
            ) : null}
          </div>
        </div>
      </div>
      {closed ? (
        <p className="text-xs text-muted-foreground sm:max-w-[13rem] sm:text-right">
          {lockedReason ?? "Opens with the course."}
        </p>
      ) : (
        <Link
          href={project.href}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 self-start rounded-md text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-9 sm:self-center"
        >
          {projectLinkLabel(project)}
          <span className="sr-only">
            {project.companionFinal ? " for the final project" : ` for course ${position}`}
          </span>
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      )}
    </div>
  );
}
