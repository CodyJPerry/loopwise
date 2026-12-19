import Link from "next/link";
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
      <p className="text-sm text-muted-foreground italic">
        {shown.length > 0 ? lead : "Only the cooldown is left. The retake opens when it ends."}
      </p>
      {shown.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground marker:text-margin">
          {shown.map((reason) => (
            <li key={reason}>{sentence(reason)}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const label = "font-mono text-[0.68rem] tracking-wide text-muted-foreground uppercase";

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
      className="relative space-y-6 rounded-md border border-status-action/30 bg-status-action/5 px-5 py-5 sm:px-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="prescription-heading" className="font-display text-2xl tracking-[-0.015em]">
          Your prescription
        </h2>
        <p className="font-mono text-xs tracking-wide text-status-action">
          {prescription.complete
            ? "All done"
            : `${doneCount} of ${prescription.weakConcepts.length} done`}
        </p>
      </div>
      <p className="max-w-prose text-muted-foreground">{doneWhen(prescription.completedWhen)}</p>

      <ol className="space-y-6">
        {prescription.weakConcepts.map((weak, i) => (
          <li key={weak.conceptId} className="space-y-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span
                aria-hidden
                className={cn("font-mono", weak.done ? "text-status-ready" : "text-margin")}
              >
                {weak.done ? "✓" : `${i + 1}.`}
              </span>
              <span className="font-display text-xl">{weak.name}</span>
              <span className="font-mono text-xs text-muted-foreground">
                scored {percentLabel(weak.mean)} this attempt
              </span>
              <span className="sr-only">{weak.done ? "(done)" : "(to do)"}</span>
            </div>
            <div className="space-y-3 pl-6">
              {weak.reread.length > 0 ? (
                <div>
                  <p className={label}>Re-read</p>
                  <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {weak.reread.map((r) => (
                      <Link
                        key={`${r.sourceId}-${r.position}`}
                        href={`/sources/${r.sourceId}#chunk-${r.position}`}
                        className="font-mono text-sm text-margin underline decoration-margin/50 underline-offset-4 hover:decoration-2"
                      >
                        {r.label}
                      </Link>
                    ))}
                  </p>
                </div>
              ) : null}
              <div>
                <p className={label}>Then explain, in writing</p>
                <div className="mt-1 max-w-prose border-l-2 border-margin/40 pl-3 italic">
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

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-status-action/20 pt-4">
        {set?.status === "ready" ? (
          <Link
            href={`${moduleHref}/practice/${set.id}`}
            className="font-display text-lg underline decoration-margin underline-offset-4 hover:decoration-2"
          >
            Open the prescribed practice →
          </Link>
        ) : set?.status === "generating" ? (
          <span role="status" className="flex items-center gap-2 text-status-busy italic">
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-status-busy" />
            Writing the prescribed practice...
          </span>
        ) : (
          <span className="text-muted-foreground italic">
            {set?.error ?? "The prescribed practice could not be written."} Ask for more practice on
            the module page instead.
          </span>
        )}
        {showAttemptLink ? (
          <Link
            href={`${moduleHref}/assessment/${assessmentId}`}
            className="text-sm underline decoration-border underline-offset-4 hover:decoration-foreground"
          >
            Review the Not Yet attempt
          </Link>
        ) : null}
        {retake?.availableAt ? (
          <span className="ml-auto font-mono text-xs tracking-wide text-status-action">
            <Countdown until={retake.availableAt} prefix="Retake opens in" />
          </span>
        ) : null}
      </div>
    </section>
  );
}
