import Link from "next/link";
import { PrescriptionPanel, ReasonList } from "@/components/assessment/prescription-panel";
import { StartAssessment } from "@/components/module/start-assessment";
import { AttemptResultView } from "@/components/quiz/attempt-result";
import { PredictProgram } from "@/components/quiz/predict-output";
import { RichTextView } from "@/components/rich-text";
import { KIND_LABEL, PASSING_SCORE, TONE_TEXT, percentLabel, scoreBand } from "@/lib/quiz";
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

const subhead = "mb-3 font-mono text-xs tracking-wide text-muted-foreground uppercase";

function Verdict({ view, rules }: Pick<OutcomeViewProps, "view" | "rules">) {
  const passed = view.outcome.outcome === "passed";
  return (
    <div className="reveal flex flex-wrap items-end gap-x-8 gap-y-3 border-y border-border py-6">
      <p
        className={cn(
          "font-display text-6xl leading-none tracking-[-0.03em] italic",
          passed ? "text-status-ready" : "text-status-action",
        )}
      >
        {passed ? "Passed" : "Not Yet"}
      </p>
      <div className="space-y-1 pb-1">
        <p className="font-mono text-sm">
          {percentLabel(view.outcome.overall)} overall
          <span className="text-muted-foreground"> · attempt {view.attemptNumber}</span>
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
      <ul className="space-y-3">
        {view.outcome.perConcept.map((c) => {
          const isWeak = weak.has(c.slug);
          return (
            <li
              key={c.slug}
              className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[14rem_1fr_11rem]"
            >
              <span className="font-display text-lg leading-snug">{c.name}</span>
              <div
                role="meter"
                aria-label={`${c.name} score`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(c.mean * 100)}
                className="relative h-2 rounded-full bg-foreground/10"
              >
                <div
                  className={cn(
                    "h-full rounded-full",
                    isWeak ? "bg-status-action" : "bg-status-ready",
                  )}
                  style={{ width: `${Math.max(2, c.mean * 100)}%` }}
                />
                <span
                  aria-hidden
                  title={`Floor ${percentLabel(rules.conceptFloor)}`}
                  className="absolute -top-1 h-4 w-px bg-margin"
                  style={{ left: `${rules.conceptFloor * 100}%` }}
                />
              </div>
              <span className="font-mono text-xs">
                <span className={isWeak ? "text-status-action" : "text-foreground"}>
                  {percentLabel(c.mean)}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · {c.items} {c.items === 1 ? "question" : "questions"}
                  {isWeak ? " · Not Yet" : ""}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ItemReview({ items }: Pick<OutcomeViewProps, "items">) {
  return (
    <div>
      <h2 className={subhead}>Every question, with the answers</h2>
      <ol className="divide-y divide-border border-y border-border">
        {items.map((item, i) => {
          const result = item.result;
          const band = result ? scoreBand(result.score) : null;
          return (
            <li key={item.activityId} id={`q-${i + 1}`}>
              <details className="group py-3" open={result ? result.score < PASSING_SCORE : false}>
                <summary className="flex cursor-pointer list-none items-baseline gap-4 [&::-webkit-details-marker]:hidden">
                  <span className="w-8 shrink-0 font-mono text-xs text-muted-foreground">
                    Q{i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="font-mono text-[0.68rem] tracking-wide text-margin uppercase">
                      {KIND_LABEL[item.kind]}
                    </span>{" "}
                    <span className="text-muted-foreground">
                      {item.conceptNames.map((c) => c.name).join(", ")}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-mono text-xs",
                      band ? TONE_TEXT[band.tone] : "text-muted-foreground",
                    )}
                  >
                    {result ? `${percentLabel(result.score)} · ${band?.label}` : "No answer"}
                  </span>
                  <span
                    aria-hidden
                    className="text-muted-foreground transition-transform group-open:rotate-90"
                  >
                    ›
                  </span>
                </summary>
                <div className="space-y-6 pt-4 pb-3 pl-12">
                  <div className="font-display text-xl leading-snug">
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
      <p className="text-muted-foreground">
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
    <div className="space-y-12">
      <Verdict view={view} rules={rules} />

      {passed ? (
        <div className="reveal space-y-2" style={{ "--i": 1 } as React.CSSProperties}>
          <p className="text-lg">This module is mastered and stays that way.</p>
          {nextModule ? (
            <Link
              href={`${topicHref}/modules/${nextModule.id}`}
              className="inline-block font-display text-2xl underline decoration-margin underline-offset-4 hover:decoration-2"
            >
              Module {nextModule.position}, {nextModule.title}, is open →
            </Link>
          ) : (
            <Link
              href={`${topicHref}#mastery`}
              className="font-display text-xl underline decoration-margin underline-offset-4"
            >
              That was the last module. See your mastery for the topic →
            </Link>
          )}
        </div>
      ) : (
        <div className="reveal space-y-6" style={{ "--i": 1 } as React.CSSProperties}>
          <p className="max-w-prose text-lg">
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
