import { ThemeWord } from "@/components/theme-word";
import Link from "next/link";
import { PrescriptionPanel, ReasonList } from "@/components/assessment/prescription-panel";
import { StartAssessment } from "@/components/module/start-assessment";
import { AttemptResultView } from "@/components/quiz/attempt-result";
import { PredictProgram } from "@/components/quiz/predict-output";
import { RichTextView } from "@/components/rich-text";
import { Meter } from "@/components/coach/meter";
import { StatusPill } from "@/components/coach/status-pill";
import { BAND_TEXT } from "@/components/quiz/focus";
import { buttonVariants } from "@/components/ui/button";
import { KIND_LABEL, PASSING_SCORE, percentLabel, scoreBand } from "@/lib/quiz";
import { cn } from "@/lib/utils";
import type { PassRules } from "@/config";
import type { ItemRich } from "@/lib/rich-text";
import type { RichAttemptResult } from "@/lib/quiz";
import type { AssessmentItemView, AssessmentView } from "@/server/services/assessments";

/** A submitted item with its prompt and result pre-rendered by the page. */
export type ReviewItem = Omit<AssessmentItemView, "result"> & {
  rich: ItemRich;
  result?: RichAttemptResult;
};

type OutcomeViewProps = {
  view: AssessmentView & { outcome: NonNullable<AssessmentView["outcome"]> };
  items: ReviewItem[];
  rules: PassRules;
  nextModule: { id: string; position: number; title: string } | null;
};

const subhead = "mb-3 text-[1.0625rem] font-bold tracking-[-0.01em]";

function Verdict({ view, rules }: Pick<OutcomeViewProps, "view" | "rules">) {
  const passed = view.outcome.outcome === "passed";
  return (
    <div
      className={cn(
        "reveal flex flex-wrap items-end gap-x-8 gap-y-3 rounded-xl p-6 sm:p-7",
        passed ? "bg-teal-soft" : "border border-border bg-card",
      )}
    >
      <div className="space-y-3">
        <StatusPill status={passed ? "mastered" : "not-yet"} label={passed ? "Pass" : "Not Yet"} />
        <p
          className={cn(
            "text-[3.25rem] leading-none font-extrabold tracking-[-0.04em]",
            passed ? "text-teal-ink" : "text-status-busy",
          )}
        >
          {passed ? "Passed." : "Not Yet."}
        </p>
      </div>
      <div className="space-y-1 pb-1">
        <p className="text-[0.9375rem] font-bold">
          {percentLabel(view.outcome.overall)} overall
          <span className="font-normal text-muted-foreground">, attempt {view.attemptNumber}</span>
        </p>
        <p className="text-sm text-muted-foreground">
          Passing takes {percentLabel(rules.passMean)} overall and at least{" "}
          {percentLabel(rules.conceptFloor)} on every concept.
        </p>
      </div>
    </div>
  );
}

function ConceptBreakdown({ view, rules }: Pick<OutcomeViewProps, "view" | "rules">) {
  const weak = new Set(view.outcome.weakConcepts);
  return (
    <div>
      <h2 className={subhead}>By concept</h2>
      <ul className="space-y-4">
        {view.outcome.perConcept.map((c) => {
          const isWeak = weak.has(c.slug);
          return (
            <li key={c.slug} className="space-y-2">
              <p className="flex items-baseline justify-between gap-4 text-[0.9375rem]">
                <span className="font-semibold">{c.name}</span>
                <span className="shrink-0 font-bold tabular-nums">{percentLabel(c.mean)}</span>
              </p>
              <Meter
                value={c.mean}
                threshold={rules.conceptFloor}
                label={`${c.name} score`}
                valueText={`${percentLabel(c.mean)}, floor ${percentLabel(rules.conceptFloor)}${isWeak ? ", Not Yet" : ""}`}
              />
              <p className="text-[0.8125rem] text-muted-foreground">
                {c.items} {c.items === 1 ? "question" : "questions"}
                {isWeak ? (
                  <>
                    , <span className="font-semibold text-status-busy">Not Yet</span>
                  </>
                ) : null}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        The <ThemeWord light="dark" dark="light" /> tick is the floor, {percentLabel(rules.conceptFloor)}, that every concept needs.
      </p>
    </div>
  );
}

function ItemReview({ items }: Pick<OutcomeViewProps, "items">) {
  return (
    <div>
      <h2 className={subhead}>Every question, with the answers</h2>
      <ol className="divide-y divide-border rounded-xl border border-border bg-card px-4 sm:px-5">
        {items.map((item, i) => {
          const result = item.result;
          const band = result ? scoreBand(result.score) : null;
          return (
            <li key={item.activityId} id={`q-${i + 1}`}>
              <details className="group py-3" open={result ? result.score < PASSING_SCORE : false}>
                <summary className="flex cursor-pointer list-none items-baseline gap-4 [&::-webkit-details-marker]:hidden">
                  <span className="w-6 shrink-0 text-[0.8125rem] font-bold text-muted-foreground tabular-nums">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 text-[0.9375rem]">
                    <span className="font-semibold">{KIND_LABEL[item.kind]}</span>{" "}
                    <span className="text-muted-foreground">
                      {item.conceptNames.map((c) => c.name).join(", ")}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 text-[0.8125rem] font-semibold",
                      band ? BAND_TEXT[band.tone] : "text-muted-foreground",
                    )}
                  >
                    {result ? `${percentLabel(result.score)}, ${band?.label}` : "No answer"}
                  </span>
                  <span
                    aria-hidden
                    className="text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
                  >
                    ›
                  </span>
                </summary>
                <div className="space-y-5 pt-4 pb-3 sm:pl-9">
                  <div className="text-[1.1875rem] leading-snug font-bold tracking-[-0.01em]">
                    <RichTextView value={item.rich.prompt} />
                  </div>
                  <PredictProgram item={item} />
                  {result ? <AttemptResultView item={item} result={result} tryNumber={1} /> : null}
                </div>
              </details>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function RetakeGate({ view }: Pick<OutcomeViewProps, "view">) {
  const retake = view.outcome.retake;
  if (!retake) return null;
  return retake.allowed ? (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        The prescription is done and every concept is ready. The retake uses new questions.
      </p>
      <StartAssessment topicId={view.topicId} moduleId={view.moduleId} retake />
    </div>
  ) : (
    <ReasonList
      lead="Before the retake:"
      reasons={retake.reasons}
      countdownShown={view.outcome.prescription !== null && retake.availableAt !== null}
    />
  );
}

/** After submission: the verdict first, then what to do next, then the evidence behind it. */
export function OutcomeView({ view, items, rules, nextModule }: OutcomeViewProps) {
  const passed = view.outcome.outcome === "passed";
  const topicHref = `/topics/${view.topicId}`;
  return (
    <div className="space-y-10">
      <Verdict view={view} rules={rules} />

      {passed ? (
        <div
          className="reveal flex flex-col gap-4 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:p-6"
          style={{ "--i": 1 } as React.CSSProperties}
        >
          <div className="min-w-0 flex-1">
            <p className="text-[0.8125rem] font-bold text-primary">
              This module is mastered and stays that way
            </p>
            <p className="mt-1 text-[1.1875rem] font-bold tracking-[-0.01em]">
              {nextModule
                ? `Module ${nextModule.position}, ${nextModule.title}, is open.`
                : "That was the last module."}
            </p>
          </div>
          {nextModule ? (
            <Link
              href={`${topicHref}/modules/${nextModule.id}`}
              className={buttonVariants({ size: "lg" })}
            >
              Go to module {nextModule.position}
            </Link>
          ) : (
            <Link href={`${topicHref}#mastery`} className={buttonVariants({ size: "lg" })}>
              See your concept scores
            </Link>
          )}
        </div>
      ) : (
        <div className="reveal space-y-6" style={{ "--i": 1 } as React.CSSProperties}>
          <p className="max-w-prose text-base">
            Not Yet means the gaps are specific and fixable. Work through the prescription, then
            take the retake with fresh questions.
          </p>
          {view.outcome.prescription ? (
            <PrescriptionPanel
              topicId={view.topicId}
              moduleId={view.moduleId}
              assessmentId={view.id}
              prescription={view.outcome.prescription}
              retake={view.outcome.retake}
            />
          ) : null}
          <RetakeGate view={view} />
        </div>
      )}

      <ConceptBreakdown view={view} rules={rules} />
      <ItemReview items={items} />
    </div>
  );
}
