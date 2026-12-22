import Link from "next/link";
import { displayAnchor } from "@/lib/anchor-label";
import { CodeBlock, plainCodeLines } from "@/components/code/code-block";
import { RichTextView } from "@/components/rich-text";
import { PredictComparison } from "@/components/quiz/predict-output";
import { formatValue } from "@/lib/challenge";
import { BAND_TEXT } from "@/components/quiz/focus";
import { PASSING_SCORE, percent, scoreBand } from "@/lib/quiz";
import { cn } from "@/lib/utils";
import type { QuestionItem, RichAttemptResult } from "@/lib/quiz";

type AttemptResultViewProps = {
  item: QuestionItem;
  result: RichAttemptResult;
  /** Total tries on this question, to show "try 2". */
  tryNumber: number;
};

function ConceptLine({
  label,
  slugs,
  names,
}: {
  label: string;
  slugs: string[];
  names: Map<string, string>;
}) {
  if (slugs.length === 0) return null;
  return (
    <p className="text-sm">
      <span className="font-bold">{label}: </span>
      {slugs.map((slug) => names.get(slug) ?? slug).join(", ")}
    </p>
  );
}

function ChoiceReveal({ item, result }: { item: QuestionItem; result: RichAttemptResult }) {
  const chosen = "optionIndex" in result.response ? result.response.optionIndex : null;
  const correct = result.reveal.correctOptionIndex;
  return (
    <ul className="space-y-1.5">
      {item.options?.map((option, position) => {
        const isCorrect = option.index === correct;
        const isChosen = option.index === chosen;
        return (
          <li
            key={option.index}
            className={cn(
              "flex items-start gap-3 rounded-[0.875rem] border px-4 py-2.5 text-[0.9375rem]",
              isCorrect
                ? "border-[1.5px] border-primary bg-teal-soft"
                : isChosen
                  ? "border-[1.5px] border-status-action/50 bg-status-action/5"
                  : "border-transparent text-muted-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "w-4 shrink-0 font-bold",
                isCorrect ? "text-primary" : "text-status-action",
              )}
            >
              {isCorrect ? "✓" : isChosen ? "✗" : ""}
            </span>
            <span className="flex-1">
              {item.rich.options?.[position] ? (
                <RichTextView value={item.rich.options[position]} inline />
              ) : (
                option.text
              )}
              {isCorrect || isChosen ? (
                <span className="ml-2 text-xs font-semibold opacity-80">
                  {isCorrect && isChosen
                    ? "Your pick, correct"
                    : isCorrect
                      ? "Correct answer"
                      : "Your pick"}
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A graded select-all answer: every option with what the learner did and what was right, said in
 * words as well as marks, so nothing depends on colour.
 */
function MultiSelectReveal({ item, result }: { item: QuestionItem; result: RichAttemptResult }) {
  const details = result.multiSelect;
  if (!details) return null;
  return (
    <div className="space-y-2">
      <p className="text-sm">
        <span className="font-bold">
          {details.correctPicks} of {details.correctCount} right options ticked
        </span>
        {details.wrongPicks > 0 ? (
          <span className="text-muted-foreground">
            , {details.wrongPicks} wrong {details.wrongPicks === 1 ? "tick" : "ticks"} taken off
          </span>
        ) : null}
      </p>
      <ul className="space-y-1.5">
        {details.options.map((option) => {
          const position = item.options?.findIndex((o) => o.index === option.index) ?? -1;
          const rich = position >= 0 ? item.rich.options?.[position] : undefined;
          const mark = option.picked
            ? option.correct
              ? { icon: "✓", text: "Ticked, correct", tone: "right" as const }
              : { icon: "✗", text: "Ticked, not correct", tone: "wrong" as const }
            : option.correct
              ? { icon: "○", text: "Missed, this one is correct", tone: "missed" as const }
              : { icon: "", text: "Left out, correctly", tone: "none" as const };
          return (
            <li
              key={option.index}
              className={cn(
                "flex items-start gap-3 rounded-[0.875rem] border px-4 py-2.5 text-[0.9375rem]",
                mark.tone === "right" && "border-[1.5px] border-primary bg-teal-soft",
                mark.tone === "wrong" &&
                  "border-[1.5px] border-status-action/50 bg-status-action/5",
                mark.tone === "missed" && "border-[1.5px] border-dashed border-primary",
                mark.tone === "none" && "border-transparent text-muted-foreground",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "w-4 shrink-0 font-bold",
                  mark.tone === "wrong" ? "text-status-action" : "text-primary",
                )}
              >
                {mark.icon}
              </span>
              <span className="min-w-0 flex-1">
                {rich ? <RichTextView value={rich} inline /> : option.text}
                <span
                  className={cn(
                    "ml-2 text-xs font-semibold",
                    mark.tone === "none" ? "opacity-70" : "opacity-85",
                  )}
                >
                  {mark.text}
                </span>
                {option.misconception ? (
                  <span className="mt-1.5 block text-sm text-muted-foreground">
                    <span className="font-semibold text-foreground">Why it is tempting: </span>
                    {option.misconception.statement}
                    {option.misconception.correction ? (
                      <>
                        {" "}
                        <span className="font-semibold text-foreground">In fact: </span>
                        {option.misconception.correction}
                      </>
                    ) : null}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const label = "text-[0.8125rem] font-bold";

/** A graded code challenge: how the hidden tests went and how the score was put together. */
function CodeTests({ item, result }: { item: QuestionItem; result: RichAttemptResult }) {
  const details = result.code;
  if (!details) return null;
  const { tests, scoreParts } = details;
  const language = item.code?.language ?? "javascript";
  const allPass = tests.passed === tests.total && !tests.couldNotFinish;
  const failure = tests.firstFailure;
  return (
    <div className="space-y-3 rounded-[0.875rem] border border-border bg-background px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className={label}>Hidden tests</p>
        <p
          className={cn(
            "text-[0.9375rem] font-bold",
            allPass ? "text-status-ready" : "text-status-busy",
          )}
        >
          {tests.passed} of {tests.total} pass
        </p>
      </div>
      <div
        aria-hidden
        className="flex h-2 gap-1 overflow-hidden"
        title={`${tests.passed} of ${tests.total} hidden tests pass`}
      >
        {Array.from({ length: tests.total }, (_, i) => (
          <span
            key={i}
            className={cn(
              "flex-1 rounded-full",
              i < tests.passed ? "bg-primary" : "bg-status-busy/30",
            )}
          />
        ))}
      </div>
      {tests.couldNotFinish ? (
        <p className="text-sm">
          The tests could not finish (the code ran too long, used too much memory or printed too
          much), so they count as Not Yet.
        </p>
      ) : null}
      {failure && !tests.couldNotFinish ? (
        <p className="font-mono text-[0.78rem] break-words text-muted-foreground">
          {failure.label.charAt(0).toUpperCase() + failure.label.slice(1)}:{" "}
          {failure.expected !== undefined ? (
            <>expected {formatValue(failure.expected, language)}</>
          ) : null}
          {failure.got !== undefined ? <>, got {formatValue(failure.got, language)}</> : null}
          {failure.error ? <> {failure.error.split("\n")[0]}</> : null}
        </p>
      ) : null}
      <p className="text-sm text-muted-foreground">
        Your explanation scored {percent(scoreParts.explanation)}%.{" "}
        {scoreParts.allPassed
          ? "Working code earns 60%, the explanation the rest."
          : "Until every hidden test passes the score stays at 50% or below."}
      </p>
    </div>
  );
}

export function AttemptResultView({ item, result, tryNumber }: AttemptResultViewProps) {
  const band = scoreBand(result.score);
  const names = new Map(item.conceptNames.map((c) => [c.slug, c.name]));
  const isChoice = item.kind === "multiple_choice";
  /** Either option kind: the explanation stays folded, since the marks already say what was right. */
  const hasOptions = isChoice || item.kind === "multi_select";
  const misconception = result.reveal.misconceptionForChosen;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <p
          className={cn(
            "text-[2.75rem] leading-none font-extrabold tracking-[-0.035em] tabular-nums",
            BAND_TEXT[band.tone],
          )}
        >
          {percent(result.score)}
          <span className="text-2xl">%</span>
        </p>
        <p className={cn("text-lg font-bold", BAND_TEXT[band.tone])}>{band.label}</p>
        <p className="ml-auto text-[0.8125rem] text-muted-foreground">
          {result.gradedBy === "model" ? "Graded by Claude" : "Checked automatically"}
          {tryNumber > 1 ? `, try ${tryNumber}` : null}
        </p>
      </div>

      {result.code ? <CodeTests item={item} result={result} /> : null}
      {result.predict ? <PredictComparison result={result} /> : null}

      <div className="max-w-prose text-base leading-relaxed">
        <RichTextView value={result.rich.feedback} />
      </div>

      <div className="space-y-1">
        <ConceptLine label="You showed" slugs={result.conceptsShown} names={names} />
        <ConceptLine label="Still missing" slugs={result.conceptsMissed} names={names} />
      </div>

      {result.reread ? (
        <p
          className={cn(
            "rounded-[0.875rem] border px-4 py-3 text-sm",
            result.score < PASSING_SCORE
              ? "border-status-busy/30 bg-status-busy/5"
              : "border-border bg-background",
          )}
        >
          <span className="font-semibold">Worth re-reading: </span>
          <Link
            href={`/sources/${result.reread.sourceId}#chunk-${result.reread.position}`}
            className="font-semibold text-primary hover:underline"
          >
            {displayAnchor(result.reread.label)}
          </Link>
        </p>
      ) : null}

      {isChoice ? <ChoiceReveal item={item} result={result} /> : null}
      {item.kind === "multi_select" ? <MultiSelectReveal item={item} result={result} /> : null}

      {misconception ? (
        <div className="border-l-2 border-teal-soft pl-4">
          <p className={label}>Why that pick is tempting</p>
          {result.rich.misconception ? (
            <>
              <div className="mt-1 text-muted-foreground line-through decoration-ink-muted/60">
                <RichTextView value={result.rich.misconception.statement} />
              </div>
              {result.rich.misconception.correction ? (
                <div className="mt-1">
                  <RichTextView value={result.rich.misconception.correction} />
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {/* predict_output: the grader already puts the explanation in the feedback above. */}
      {result.predict ? null : (
        <details className="group" open={!hasOptions && result.score < PASSING_SCORE}>
          <summary className="cursor-pointer list-none text-sm font-semibold text-primary hover:text-primary-hover [&::-webkit-details-marker]:hidden">
            <span
              aria-hidden
              className="mr-1.5 inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none"
            >
              ›
            </span>
            {hasOptions
              ? "The explanation"
              : result.rich.solution
                ? "A reference solution"
                : "A strong answer"}
          </summary>
          <div className="mt-3 space-y-4 rounded-[0.875rem] border border-border bg-background px-4 py-4">
            {result.rich.solution ? <RichTextView value={result.rich.solution} /> : null}
            {result.rich.solution ? <p className={label}>Why it works</p> : null}
            <RichTextView value={result.rich.answer} />
            {result.rich.rubricFull ? (
              <div className="text-sm text-muted-foreground">
                <p className="font-bold">Full marks</p>
                <RichTextView value={result.rich.rubricFull} className="mt-1 space-y-2" />
              </div>
            ) : null}
          </div>
        </details>
      )}

      {"code" in result.response ? (
        <details className="group">
          <summary className="cursor-pointer list-none text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <span
              aria-hidden
              className="mr-1.5 inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none"
            >
              ›
            </span>
            Your code and explanation
          </summary>
          <div className="mt-2 space-y-3">
            {result.rich.code ? (
              <RichTextView value={result.rich.code} />
            ) : (
              <CodeBlock
                lines={plainCodeLines(result.response.code)}
                lang={item.code?.language ?? "text"}
              />
            )}
            <p className="max-w-prose whitespace-pre-wrap text-muted-foreground">
              {result.response.explanation}
            </p>
          </div>
        </details>
      ) : null}

      {"text" in result.response ? (
        <details className="group">
          <summary className="cursor-pointer list-none text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <span
              aria-hidden
              className="mr-1.5 inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none"
            >
              ›
            </span>
            Your answer
          </summary>
          <p className="mt-2 max-w-prose whitespace-pre-wrap text-muted-foreground">
            {result.response.text}
          </p>
        </details>
      ) : null}
    </div>
  );
}
