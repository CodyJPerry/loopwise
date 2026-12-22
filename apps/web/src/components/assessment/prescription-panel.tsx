import Link from "next/link";
import { displayAnchor } from "@/lib/anchor-label";
import { Check } from "lucide-react";
import { StatusPill } from "@/components/coach/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { Countdown } from "@/components/module/countdown";
import { RichMarkdown } from "@/components/rich-markdown";
import { percentLabel } from "@/lib/quiz";
import { cn } from "@/lib/utils";
import type { AssessmentView } from "@/server/services/assessments";

type Outcome = NonNullable<AssessmentView["outcome"]>;

type PrescriptionPanelProps = {
  topicId: string;
  moduleId: string;
  assessmentId: string;
  prescription: NonNullable<Outcome["prescription"]>;
  retake: Outcome["retake"];
  /** On the module page, link back to the attempt; on the attempt page that link is pointless. */
  showAttemptLink?: boolean;
};

/** The service phrases it as a clause ("each weak concept has ..."); make it a sentence. */
function doneWhen(clause: string): string {
  const text = clause.trim().replace(/\.$/, "");
  return /^done when/i.test(text) ? `${text}.` : `Done when ${text}.`;
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * Why the assessment or retake cannot start yet. With a prescription panel on screen the live
 * countdown already shows the cooldown, so its static reason is left out instead of repeated.
 */
export function ReasonList({
  lead,
  reasons,
  countdownShown,
}: {
  lead: string;
  reasons: string[];
  countdownShown: boolean;
}) {
  const shown = countdownShown
    ? reasons.filter((r) => !r.startsWith("The retake opens in"))
    : reasons;
  return (
    <div>
      <p className="text-sm font-semibold text-muted-foreground">
        {shown.length > 0 ? lead : "Only the cooldown is left. The retake opens when it ends."}
      </p>
      {shown.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground marker:text-locked">
          {shown.map((reason) => (
            <li key={reason}>{sentence(reason)}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const label = "text-[0.8125rem] font-bold";

/**
 * What to do after a Not Yet, as a short to-do list: per weak concept, re-read the cited
 * passages, explain it in writing, then the prescribed practice set and the retake cooldown.
 * Completion is live: it reads the learner's written answers since the attempt.
 */
export function PrescriptionPanel({
  topicId,
  moduleId,
  assessmentId,
  prescription,
  retake,
  showAttemptLink = false,
}: PrescriptionPanelProps) {
  const moduleHref = `/topics/${topicId}/modules/${moduleId}`;
  const set = prescription.practiceSet;
  const doneCount = prescription.weakConcepts.filter((w) => w.done).length;

  return (
    <section
      aria-labelledby="prescription-heading"
      className="space-y-5 rounded-xl border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="prescription-heading" className="text-[1.3125rem] font-bold tracking-[-0.015em]">
          Your prescription
        </h2>
        <StatusPill
          status={prescription.complete ? "mastered" : "not-yet"}
          label={
            prescription.complete
              ? "All done"
              : `${doneCount} of ${prescription.weakConcepts.length} done`
          }
        />
      </div>
      <p className="max-w-prose text-sm text-muted-foreground">
        {doneWhen(prescription.completedWhen)}
      </p>

      <ol className="space-y-5">
        {prescription.weakConcepts.map((weak, i) => (
          <li key={weak.conceptId} className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span
                aria-hidden
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                  weak.done ? "bg-primary text-primary-foreground" : "bg-teal-soft text-primary",
                )}
              >
                {weak.done ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
              </span>
              <span className="text-[1.0625rem] font-bold">{weak.name}</span>
              <span className="text-[0.8125rem] text-muted-foreground">
                scored {percentLabel(weak.mean)} this attempt
              </span>
              <span className="sr-only">{weak.done ? "(done)" : "(to do)"}</span>
            </div>
            <div className="space-y-3 pl-10">
              {weak.reread.length > 0 ? (
                <div>
                  <p className={label}>Re-read</p>
                  <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {weak.reread.map((r) => (
                      <Link
                        key={`${r.sourceId}-${r.position}`}
                        href={`/sources/${r.sourceId}#chunk-${r.position}`}
                        className="text-sm font-semibold text-primary hover:text-primary-hover hover:underline"
                      >
                        {displayAnchor(r.label)}
                      </Link>
                    ))}
                  </p>
                </div>
              ) : null}
              <div>
                <p className={label}>Then explain, in writing</p>
                <div className="mt-1 max-w-prose rounded-r-lg border-l-[3px] border-primary bg-teal-soft px-3 py-2 text-[0.9375rem]">
                  <RichMarkdown text={weak.explainPrompt} inline />
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {weak.done
                    ? `Written ${weak.newWrittenAttempts === 1 ? "once" : `${weak.newWrittenAttempts} times`} since the attempt.`
                    : "Answer a written question on it in the prescribed practice below."}
                </p>
              </div>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-border pt-4">
        {set?.status === "ready" ? (
          <Link
            href={`${moduleHref}/practice/${set.id}`}
            className={buttonVariants({ size: "lg" })}
          >
            Open the prescribed practice
          </Link>
        ) : set?.status === "generating" ? (
          <span
            role="status"
            className="flex items-center gap-2 text-sm font-semibold text-status-busy"
          >
            <span
              aria-hidden
              className="size-2 animate-pulse rounded-full bg-status-busy motion-reduce:animate-none"
            />
            Writing the prescribed practice...
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">
            {set?.error ?? "The prescribed practice could not be written."} Ask for more practice on
            the module page instead.
          </span>
        )}
        {showAttemptLink ? (
          <Link
            href={`${moduleHref}/assessment/${assessmentId}`}
            className="text-sm font-semibold text-primary hover:underline"
          >
            Review the Not Yet attempt
          </Link>
        ) : null}
        {retake?.availableAt ? (
          <span className="inline-flex h-7 items-center rounded-full bg-status-busy/10 px-3 text-[0.8125rem] font-semibold text-status-busy sm:ml-auto">
            <Countdown until={retake.availableAt} prefix="Retake opens in" />
          </span>
        ) : null}
      </div>
    </section>
  );
}
