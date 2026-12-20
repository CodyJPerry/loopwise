import Link from "next/link";
import { RichTextView } from "@/components/rich-text";
import { PredictComparison } from "@/components/quiz/predict-output";
import { formatValue } from "@/lib/challenge";
import { PASSING_SCORE, TONE_TEXT, percent, scoreBand } from "@/lib/quiz";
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
      <span className="font-mono text-[0.7rem] tracking-wide text-muted-foreground uppercase">
        {label}{" "}
      </span>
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
              "flex items-start gap-3 rounded-md border px-4 py-2.5",
              isCorrect
                ? "border-status-ready/50 bg-status-ready/8"
                : isChosen
                  ? "border-status-failed/40 bg-status-failed/6"
                  : "border-transparent text-muted-foreground",
            )}
          >
            <span aria-hidden className="w-4 shrink-0 font-mono">
              {isCorrect ? "✓" : isChosen ? "✗" : ""}
            </span>
            <span className="flex-1">
              {item.rich.options?.[position] ? (
                <RichTextView value={item.rich.options[position]} inline />
              ) : (
                option.text
              )}
              {isCorrect || isChosen ? (
                <span className="ml-2 font-mono text-[0.65rem] tracking-wide uppercase opacity-80">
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

const label = "font-mono text-[0.7rem] tracking-wide text-muted-foreground uppercase";

/** A graded code challenge: how the hidden tests went and how the score was put together. */
function CodeTests({ item, result }: { item: QuestionItem; result: RichAttemptResult }) {
  const details = result.code;
  if (!details) return null;
  const { tests, scoreParts } = details;
  const language = item.code?.language ?? "javascript";
  const allPass = tests.passed === tests.total && !tests.couldNotFinish;
  const failure = tests.firstFailure;
  return (
    <div className="space-y-3 rounded-md border border-border bg-card/60 px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className={label}>Hidden tests</p>
        <p
          className={cn(
            "font-display text-lg italic",
            allPass ? "text-status-ready" : "text-status-failed",
          )}
        >
          {tests.passed} of {tests.total} pass
        </p>
      </div>
      <div
        aria-hidden
        className="flex h-1.5 gap-0.5 overflow-hidden rounded-full"
        title={`${tests.passed} of ${tests.total} hidden tests pass`}
      >
        {Array.from({ length: tests.total }, (_, i) => (
          <span
            key={i}
            className={cn("flex-1", i < tests.passed ? "bg-status-ready" : "bg-status-failed/35")}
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
  const misconception = result.reveal.misconceptionForChosen;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <p className={cn("font-display text-5xl tracking-[-0.03em]", TONE_TEXT[band.tone])}>
          {percent(result.score)}
          <span className="text-2xl">%</span>
        </p>
        <p className={cn("font-display text-xl italic", TONE_TEXT[band.tone])}>{band.label}</p>
        <p className="ml-auto font-mono text-[0.7rem] tracking-wide text-muted-foreground">
          {result.gradedBy === "model" ? "Graded by Claude" : "Checked automatically"}
          {tryNumber > 1 ? ` · try ${tryNumber}` : null}
        </p>
      </div>

      {result.code ? <CodeTests item={item} result={result} /> : null}
      {result.predict ? <PredictComparison result={result} /> : null}

      <div className="max-w-prose text-lg">
        <RichTextView value={result.rich.feedback} />
      </div>

      <div className="space-y-1">
        <ConceptLine label="You showed" slugs={result.conceptsShown} names={names} />
        <ConceptLine label="Still missing" slugs={result.conceptsMissed} names={names} />
      </div>

      {result.reread ? (
        <p
          className={cn(
            "rounded-md border px-4 py-3",
            result.score < PASSING_SCORE
              ? "border-margin/40 bg-margin/5"
              : "border-border bg-card/60",
          )}
        >
          <span className="italic">Worth re-reading: </span>
          <Link
            href={`/sources/${result.reread.sourceId}#chunk-${result.reread.position}`}
            className="font-mono text-sm underline decoration-margin underline-offset-4 hover:decoration-2"
          >
            {result.reread.label}
          </Link>
        </p>
      ) : null}

      {isChoice ? <ChoiceReveal item={item} result={result} /> : null}

      {misconception ? (
        <div className="border-l-2 border-margin/50 pl-4">
          <p className="font-mono text-[0.7rem] tracking-wide text-muted-foreground uppercase">
            Why that pick is tempting
          </p>
          {result.rich.misconception ? (
            <>
              <div className="mt-1 text-muted-foreground line-through decoration-margin/50">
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
        <details className="group" open={!isChoice && result.score < PASSING_SCORE}>
          <summary className="cursor-pointer list-none text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <span
              aria-hidden
              className="mr-1.5 inline-block transition-transform group-open:rotate-90"
            >
              ›
            </span>
            {isChoice
              ? "The explanation"
              : result.rich.solution
                ? "A reference solution"
                : "A strong answer"}
          </summary>
          <div className="mt-3 space-y-4 rounded-md border border-border bg-card/60 px-4 py-4">
            {result.rich.solution ? <RichTextView value={result.rich.solution} /> : null}
            {result.rich.solution ? <p className={label}>Why it works</p> : null}
            <RichTextView value={result.rich.answer} />
            {result.rich.rubricFull ? (
              <div className="text-sm text-muted-foreground">
                <p className="font-mono text-[0.7rem] tracking-wide uppercase">Full marks</p>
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
              className="mr-1.5 inline-block transition-transform group-open:rotate-90"
            >
              ›
            </span>
            Your code and explanation
          </summary>
          <div className="mt-2 space-y-3">
            {result.rich.code ? (
              <RichTextView value={result.rich.code} />
            ) : (
              <pre className="overflow-x-auto rounded-md border border-border bg-card px-4 py-3 font-mono text-[0.82rem]">
                <code>{result.response.code}</code>
              </pre>
            )}
            <p className="max-w-prose whitespace-pre-wrap text-muted-foreground italic">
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
              className="mr-1.5 inline-block transition-transform group-open:rotate-90"
            >
              ›
            </span>
            Your answer
          </summary>
          <p className="mt-2 max-w-prose whitespace-pre-wrap text-muted-foreground italic">
            {result.response.text}
          </p>
        </details>
      ) : null}
    </div>
  );
}
