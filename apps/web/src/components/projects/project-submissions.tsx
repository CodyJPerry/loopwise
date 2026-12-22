import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { formatDate } from "@/lib/format";
import type { SubmissionStatus, SubmissionView } from "@/lib/project-view";
import { cn } from "@/lib/utils";
import { retrySubmissionAction } from "@/server/actions/projects";
import { verdictText } from "./project-labels";
import { ProjectPress } from "./project-press";
import { SubmissionMeta } from "./project-review";

const STAGES: { key: SubmissionStatus; label: string }[] = [
  { key: "queued", label: "Waiting for the worker" },
  { key: "fetching", label: "Copying your repo" },
  { key: "reviewing", label: "Reviewing your code" },
];

/** A submission in flight: which step it is on. The page refreshes itself every 5 s. */
export function SubmissionWaiting({ submission }: { submission: SubmissionView }) {
  const current = STAGES.findIndex((s) => s.key === submission.status);
  return (
    <div className="space-y-4">
      <SubmissionMeta submission={submission} />
      <ol className="flex flex-col gap-2 sm:flex-row sm:gap-6">
        {STAGES.map((stage, i) => (
          <li key={stage.key} className="flex items-center gap-2 text-sm">
            <span
              aria-hidden
              className={cn(
                "size-2.5 rounded-full",
                i < current && "bg-primary",
                i === current && "animate-pulse bg-primary",
                i > current && "bg-muted",
              )}
            />
            <span className={cn(i === current ? "font-semibold" : "text-muted-foreground")}>
              {stage.label}
            </span>
            <span className="sr-only">
              {i < current ? "(done)" : i === current ? "(in progress)" : "(next)"}
            </span>
          </li>
        ))}
      </ol>
      <p role="status" className="text-sm text-muted-foreground">
        A review usually takes a few minutes. You can leave this page; it updates itself.
      </p>
    </div>
  );
}

/** The latest submission failed: why, and Try again (fetches and reviews again). */
export function SubmissionFailed({
  submission,
  courseId,
}: {
  submission: SubmissionView;
  courseId: string;
}) {
  return (
    <div role="alert" className="space-y-3">
      <SubmissionMeta submission={submission} />
      <p className="text-[0.9375rem]">
        {submission.error ?? "The review did not finish. The server log has the details."}
      </p>
      <ProjectPress
        action={retrySubmissionAction}
        fields={{ submissionId: submission.id, courseId }}
        label="Try again"
        pendingLabel="Starting again..."
        icon={<RotateCcw aria-hidden />}
      />
    </div>
  );
}

function historyLabel(s: SubmissionView): string {
  if (s.status === "ready" && s.verdict) {
    return verdictText(s.verdict, s.requiredMet ?? 0, s.requiredTotal ?? 0);
  }
  if (s.status === "failed") return "Did not finish";
  return "In review";
}

/** Every submission, newest first; each opens its own review (`?submission=`). */
export function SubmissionHistory({
  submissions,
  shownId,
  baseHref,
}: {
  submissions: SubmissionView[];
  shownId: string | null;
  baseHref: string;
}) {
  if (submissions.length < 2) return null;
  return (
    <ol className="space-y-1">
      {submissions.map((s, i) => {
        const shown = s.id === shownId;
        return (
          <li key={s.id}>
            <Link
              href={i === 0 ? baseHref : `${baseHref}?submission=${s.id}`}
              aria-current={shown ? "true" : undefined}
              className={cn(
                "flex min-h-11 flex-wrap items-center justify-between gap-x-3 rounded-lg px-3 py-2 text-sm hover:bg-muted",
                shown && "bg-teal-soft hover:bg-teal-soft",
              )}
            >
              <span className="font-semibold">
                Attempt {submissions.length - i}
                <span className="ml-2 font-normal text-muted-foreground">
                  {formatDate(s.createdAt)}
                  {s.commitSha ? ` · ${s.commitSha.slice(0, 7)}` : ""}
                </span>
              </span>
              <span
                className={cn(
                  "text-xs font-bold",
                  s.verdict === "met" ? "text-teal-ink" : "text-muted-foreground",
                )}
              >
                {historyLabel(s)}
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
