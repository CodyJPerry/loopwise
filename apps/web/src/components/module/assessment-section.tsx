import Link from "next/link";
import { PrescriptionPanel, ReasonList } from "@/components/assessment/prescription-panel";
import { StartAssessment } from "@/components/module/start-assessment";
import { buttonVariants } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AssessmentView, ModuleProgress } from "@/server/services/assessments";

type Attempt = ModuleProgress["assessments"][number];

/** Learner-facing words for each status. Never "fail": an unwritten attempt "could not be written". */
const STATUS: Record<Attempt["status"], { label: string; tone: string }> = {
  generating: { label: "Being written", tone: "text-status-busy" },
  in_progress: { label: "In progress", tone: "text-status-busy" },
  passed: { label: "Passed", tone: "text-status-ready" },
  not_yet: { label: "Not Yet", tone: "text-status-action" },
  failed: { label: "Could not be written", tone: "text-muted-foreground" },
};

function assessmentHref(topicId: string, moduleId: string, assessmentId: string) {
  return `/topics/${topicId}/modules/${moduleId}/assessment/${assessmentId}`;
}

export function AssessmentSection({
  progress,
  notYet,
}: {
  progress: ModuleProgress;
  /** The Not Yet attempt a retake is waiting on, for its prescription. */
  notYet: AssessmentView | null;
}) {
  const { topicId, id: moduleId } = progress.module;
  const gate = progress.canStartAssessment;
  const active = progress.assessments.find((a) => a.id === progress.activeAssessmentId);

  return (
    <div className="space-y-8">
      {progress.state === "mastered" ? (
        <p className="text-lg">
          <span className="text-status-ready">✓</span> You passed this module
          {progress.masteredAt ? ` on ${formatDate(progress.masteredAt)}` : ""}. It stays mastered.
        </p>
      ) : active ? (
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={assessmentHref(topicId, moduleId, active.id)}
            className={buttonVariants({ size: "lg", className: "px-4" })}
          >
            {active.status === "generating"
              ? "Open the assessment (being written)"
              : "Resume the assessment"}
          </Link>
          <span className="text-sm text-muted-foreground">Attempt {active.attemptNumber}</span>
        </div>
      ) : (
        <>
          {notYet?.outcome?.prescription ? (
            <PrescriptionPanel
              topicId={topicId}
              moduleId={moduleId}
              assessmentId={notYet.id}
              prescription={notYet.outcome.prescription}
              retake={notYet.outcome.retake}
              showAttemptLink
            />
          ) : null}
          {gate.allowed ? (
            <div className="space-y-2">
              <p className="max-w-prose text-muted-foreground">
                Every concept is ready. The assessment uses fresh questions you have not seen,
                mostly written. Scores stay hidden until you submit.
              </p>
              <StartAssessment
                topicId={topicId}
                moduleId={moduleId}
                retake={progress.retake !== null}
              />
            </div>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                disabled
                aria-describedby="assessment-reasons"
                className={buttonVariants({ size: "lg", className: "px-4" })}
              >
                {progress.retake ? "Start the retake" : "Start the assessment"}
              </button>
              <div id="assessment-reasons">
                <ReasonList
                  lead="Not available yet:"
                  reasons={gate.reasons}
                  countdownShown={Boolean(
                    notYet?.outcome?.prescription && notYet.retakeAvailableAt,
                  )}
                />
              </div>
            </div>
          )}
        </>
      )}

      {progress.assessments.length > 0 ? (
        <div>
          <h3 className="mb-2 font-mono text-xs tracking-wide text-muted-foreground uppercase">
            Attempts
          </h3>
          <ol className="divide-y divide-border border-y border-border">
            {progress.assessments.map((a) => {
              const status = STATUS[a.status];
              const reviewable =
                a.status === "passed" || a.status === "not_yet" || a.status === "in_progress";
              return (
                <li key={a.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5">
                  <span className="font-display">Attempt {a.attemptNumber}</span>
                  <span className={cn("font-mono text-xs tracking-wide uppercase", status.tone)}>
                    {status.label}
                  </span>
                  {a.overall !== null ? (
                    <span className="font-mono text-xs text-muted-foreground">
                      {Math.round(a.overall * 100)}%
                    </span>
                  ) : null}
                  <span className="font-mono text-[0.7rem] text-muted-foreground">
                    {a.submittedAt
                      ? `submitted ${formatDate(a.submittedAt)}`
                      : a.startedAt
                        ? `started ${formatDate(a.startedAt)}`
                        : null}
                  </span>
                  {a.status === "failed" && a.error ? (
                    <span className="w-full text-sm text-muted-foreground italic">{a.error}</span>
                  ) : null}
                  {reviewable ? (
                    <Link
                      href={assessmentHref(topicId, moduleId, a.id)}
                      className="ml-auto text-sm underline decoration-border underline-offset-4 hover:decoration-foreground"
                    >
                      {a.status === "in_progress" ? "Resume" : "Review"}
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
