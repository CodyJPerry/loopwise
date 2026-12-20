import Link from "next/link";
import { PrescriptionPanel, ReasonList } from "@/components/assessment/prescription-panel";
import { LockedCard } from "@/components/coach/locked-card";
import { StatusPill, type Status } from "@/components/coach/status-pill";
import { StartAssessment } from "@/components/module/start-assessment";
import { buttonVariants } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AssessmentView, ModuleProgress } from "@/server/services/assessments";

type Attempt = ModuleProgress["assessments"][number];

/** Learner-facing words for each status. Never "fail": an unwritten attempt "could not be written". */
const STATUS: Record<Attempt["status"], { label: string; pill: Status }> = {
  generating: { label: "Being written", pill: "open" },
  in_progress: { label: "In progress", pill: "open" },
  passed: { label: "Passed", pill: "mastered" },
  not_yet: { label: "Not Yet", pill: "not-yet" },
  failed: { label: "Could not be written", pill: "locked" },
};

const card = "rounded-xl border border-border bg-card p-5 sm:p-[1.375rem]";
const cardTitle = "text-[0.9375rem] font-bold";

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
    <div className="space-y-5">
      {progress.state === "mastered" ? (
        <div className={cn(card, "flex flex-wrap items-center gap-3")}>
          <StatusPill status="mastered" label="Passed" />
          <p className="text-[0.9375rem]">
            You passed this module
            {progress.masteredAt ? ` on ${formatDate(progress.masteredAt)}` : ""}. It stays
            mastered.
          </p>
        </div>
      ) : active ? (
        <div className={cn(card, "flex flex-col gap-4 sm:flex-row sm:items-center")}>
          <div className="min-w-0 flex-1">
            <p className={cardTitle}>Assessment, attempt {active.attemptNumber}</p>
            <p className="text-sm text-muted-foreground">
              {active.status === "generating"
                ? "Your questions are being written."
                : "Your answers are saved as you go. Scores stay hidden until you submit."}
            </p>
          </div>
          <Link
            href={assessmentHref(topicId, moduleId, active.id)}
            className={buttonVariants({ size: "lg" })}
          >
            {active.status === "generating" ? "Open the assessment" : "Resume the assessment"}
          </Link>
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
            <div
              className={cn(
                card,
                "flex flex-col gap-4 border-[1.5px] border-primary sm:flex-row sm:items-center",
              )}
            >
              <div className="min-w-0 flex-1">
                <p className={cardTitle}>{progress.retake ? "Retake" : "Assessment"}</p>
                <p className="text-sm text-muted-foreground">
                  Every concept is ready. Fresh questions you have not seen, mostly written. Scores
                  stay hidden until you submit, and a Pass unlocks the next module.
                </p>
              </div>
              <StartAssessment
                topicId={topicId}
                moduleId={moduleId}
                retake={progress.retake !== null}
              />
            </div>
          ) : (
            <LockedCard
              title={progress.retake ? "Retake" : "Assessment"}
              reason={
                <div className="space-y-2">
                  <p>Mostly written questions. A Pass unlocks the next module.</p>
                  <ReasonList
                    lead="Opens when:"
                    reasons={gate.reasons}
                    countdownShown={Boolean(
                      notYet?.outcome?.prescription && notYet.retakeAvailableAt,
                    )}
                  />
                </div>
              }
            />
          )}
        </>
      )}

      {progress.assessments.length > 0 ? (
        <div>
          <h3 className="mb-2 text-sm font-bold">Attempts</h3>
          <ol className="divide-y divide-border rounded-xl border border-border bg-card px-4">
            {progress.assessments.map((a) => {
              const status = STATUS[a.status];
              const reviewable =
                a.status === "passed" || a.status === "not_yet" || a.status === "in_progress";
              return (
                <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                  <span className="text-sm font-semibold">Attempt {a.attemptNumber}</span>
                  <StatusPill status={status.pill} label={status.label} />
                  {a.overall !== null ? (
                    <span className="text-sm font-semibold tabular-nums">
                      {Math.round(a.overall * 100)}%
                    </span>
                  ) : null}
                  <span className="text-[0.8125rem] text-muted-foreground">
                    {a.submittedAt
                      ? `submitted ${formatDate(a.submittedAt)}`
                      : a.startedAt
                        ? `started ${formatDate(a.startedAt)}`
                        : null}
                  </span>
                  {a.status === "failed" && a.error ? (
                    <span className="w-full text-sm text-muted-foreground">{a.error}</span>
                  ) : null}
                  {reviewable ? (
                    <Link
                      href={assessmentHref(topicId, moduleId, a.id)}
                      className="ml-auto text-sm font-semibold text-primary hover:underline"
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
