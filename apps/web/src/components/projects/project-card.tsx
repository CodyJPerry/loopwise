import Link from "next/link";
import { ArrowRight, Hammer } from "lucide-react";
import type { ProjectSummary } from "@/lib/project-view";
import { cn } from "@/lib/utils";
import { DifficultyBadge } from "./difficulty-badge";
import { PROJECT_STATE_LABEL, PROJECT_STATE_TONE, kindLabel } from "./project-labels";

function cardCopy(summary: ProjectSummary): { line: string; cta: string } {
  switch (summary.state) {
    case "no-brief":
      return {
        line: "Build something with what this course teaches. The project must be Met to finish the course.",
        cta: "See the project",
      };
    case "generating":
      return { line: "The brief is being written.", cta: "Open the project" };
    case "brief-failed":
      return {
        line: "The brief could not be written. You can try again.",
        cta: "Open the project",
      };
    case "brief-ready":
      return { line: "Your brief is ready. Build it and submit your repo.", cta: "Open the brief" };
    case "in-review":
      return { line: "Your solution is being reviewed.", cta: "Open the project" };
    case "review-failed":
      return { line: "The review did not finish. You can try again.", cta: "Open the project" };
    case "not-yet":
      return {
        line: `${summary.requiredMet} of ${summary.requiredTotal} required stories met. Improve it and resubmit.`,
        cta: summary.unviewedReview ? "Read your review" : "Improve your solution",
      };
    case "met":
      return {
        line: "Every required story is met.",
        cta: summary.unviewedReview ? "Read your review" : "Open the project",
      };
  }
}

/** The topic page's card for its course's project: kind, title, status and the way in. */
export function ProjectCard({ summary }: { summary: ProjectSummary }) {
  const { line, cta } = cardCopy(summary);
  const capstone = summary.kind === "capstone";
  return (
    <section
      aria-labelledby="course-project-heading"
      className={cn(
        "rounded-xl border bg-card p-4 sm:p-5",
        capstone ? "border-primary/50 shadow-[inset_4px_0_0_var(--primary)]" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="course-project-heading" className="flex items-center gap-2 text-sm font-bold">
          <Hammer aria-hidden className="size-4 text-primary" />
          {kindLabel(summary.kind)}
        </h2>
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-xs font-bold",
            PROJECT_STATE_TONE[summary.state],
          )}
        >
          {PROJECT_STATE_LABEL[summary.state]}
        </span>
      </div>
      {summary.title ? (
        <p className="mt-2 text-[1.0625rem] font-extrabold tracking-[-0.01em]">{summary.title}</p>
      ) : null}
      {summary.difficulty ? (
        <DifficultyBadge difficulty={summary.difficulty} className="mt-2" />
      ) : null}
      <p className="mt-2 text-sm text-muted-foreground">{line}</p>
      <Link
        href={summary.href}
        className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline"
      >
        {cta}
        <ArrowRight aria-hidden className="size-4" />
      </Link>
    </section>
  );
}
