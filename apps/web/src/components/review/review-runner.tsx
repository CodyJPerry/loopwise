"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ChallengeWorkspace } from "@/components/challenge/workspace";
import { AttemptResultView } from "@/components/quiz/attempt-result";
import { PredictProgram } from "@/components/quiz/predict-output";
import { QuestionForm } from "@/components/quiz/question-form";
import { RichTextView } from "@/components/rich-text";
import { ReviewSummaryView, type SummaryContext } from "@/components/review/review-summary";
import { DEFAULT_RULES, type ChallengeRules } from "@/lib/challenge";
import {
  KIND_LABEL,
  TONE_BG,
  scoreBand,
  type QuestionItem,
  type RichAttemptResult,
} from "@/lib/quiz";
import { cn } from "@/lib/utils";
import { answerReviewItemAction, completeReviewAction } from "@/server/actions/review";
import type { AttemptResponse } from "@/server/services/attempts";
import type { ReviewSummary } from "@/server/services/review";

export type ReviewRunnerItem = QuestionItem & {
  itemId: string;
  concept: { id: string; slug: string; name: string };
  module: { id: string; position: number; title: string };
  topic: { id: string; title: string };
  /** The review answer, once given. Each item is answered once. */
  result: RichAttemptResult | null;
};

type ReviewRunnerProps = {
  sessionId: string;
  items: ReviewRunnerItem[];
  /** Set when the session is already complete (a reload after the last answer). */
  initialSummary: ReviewSummary | null;
  context: SummaryContext;
  rules?: ChallengeRules;
};

/** How many cards peek out behind the current one: the deck thins as the session goes. */
const STACK_MAX = 3;

const firstOpen = (items: ReviewRunnerItem[], results: Map<string, RichAttemptResult>) =>
  items.findIndex((item) => !results.has(item.itemId));

export function ReviewRunner({
  sessionId,
  items,
  initialSummary,
  context,
  rules = DEFAULT_RULES,
}: ReviewRunnerProps) {
  // Results are owned here after mount; revalidation re-renders must not reset them.
  const [results, setResults] = useState(
    () =>
      new Map(items.flatMap((item) => (item.result ? [[item.itemId, item.result] as const] : []))),
  );
  const [summary, setSummary] = useState<ReviewSummary | null>(initialSummary);
  const [index, setIndex] = useState(() => {
    const open = firstOpen(items, results);
    return open === -1 ? items.length : open;
  });
  const [drafts, setDrafts] = useState<Map<string, string>>(() => new Map());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const item = items[index];
  const shown = item ? results.get(item.itemId) : undefined;
  const answered = results.size;
  const remaining = items.length - answered;
  const inWorkspace = item?.kind === "code_challenge" && item.code !== undefined && !shown;

  const focusHeading = useCallback(() => {
    requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    });
  }, []);

  // After grading, park focus on Next so a plain Enter moves on; the result itself is announced
  // by the polite live region around it.
  useEffect(() => {
    if (shown) nextRef.current?.focus({ preventScroll: true });
  }, [shown]);

  function goNext() {
    const open = firstOpen(items, results);
    setIndex(open === -1 ? items.length : open);
    setError(null);
    focusHeading();
  }

  function submit(target: ReviewRunnerItem, response: AttemptResponse) {
    setError(null);
    startTransition(async () => {
      const outcome = await answerReviewItemAction(sessionId, target.itemId, response);
      if (outcome.status === "error") {
        setError(outcome.message);
        return; // the draft stays as typed
      }
      setResults((prev) => new Map(prev).set(target.itemId, outcome.result));
      setDrafts((prev) => {
        const next = new Map(prev);
        next.delete(target.itemId);
        return next;
      });
      if (outcome.completed && outcome.summary) setSummary(outcome.summary);
    });
  }

  function finish() {
    setError(null);
    startTransition(async () => {
      const outcome = await completeReviewAction(sessionId);
      if (outcome.status === "error") setError(outcome.message);
      else setSummary(outcome.summary);
    });
  }

  const progress = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <p className="font-mono text-xs tracking-wide text-muted-foreground">
        <span className="text-foreground">
          {Math.min(answered + (shown ? 0 : 1), items.length)}
        </span>{" "}
        of {items.length}
      </p>
      <span aria-hidden className="flex flex-wrap gap-1">
        {items.map((it, i) => {
          const result = results.get(it.itemId);
          const band = result ? scoreBand(result.score) : null;
          return (
            <span
              key={it.itemId}
              className={cn(
                "h-1.5 w-5 rounded-full",
                band ? TONE_BG[band.tone] : "bg-foreground/15",
                i === index && !band && "bg-foreground/60",
              )}
            />
          );
        })}
      </span>
    </div>
  );

  if (!item) {
    return (
      <div className="space-y-10">
        {progress}
        <h2 ref={headingRef} tabIndex={-1} className="sr-only">
          Session summary
        </h2>
        {summary ? (
          <ReviewSummaryView summary={summary} items={items} context={context} />
        ) : (
          // Every item answered but the session never closed (rare): close it by hand.
          <div className="space-y-3">
            <p className="font-display text-2xl">Every question is answered.</p>
            <Button type="button" size="lg" onClick={finish} disabled={pending}>
              {pending ? "Closing..." : "See the summary"}
            </Button>
            {error ? (
              <p role="alert" className="text-destructive italic">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  const isLast = remaining === 0;
  const stack = Math.min(STACK_MAX, Math.max(0, remaining - (shown ? 0 : 1)));

  return (
    <div className="space-y-8">
      {progress}
      <div className="relative isolate">
        {/* The cards still to come, peeking out under this one. */}
        {Array.from({ length: stack }, (_, i) => (
          <span
            key={i}
            aria-hidden
            className="absolute inset-x-0 top-0 h-full rounded-md border border-foreground/10 bg-card/90 shadow-[0_1px_0_rgb(0_0_0/0.03)]"
            style={{
              transform: `translateY(${(i + 1) * 7}px) rotate(${i % 2 === 0 ? 0.6 : -0.5}deg)`,
              zIndex: -1 - i,
              opacity: 1 - i * 0.22,
            }}
          />
        ))}
        <article
          key={item.itemId}
          aria-labelledby="review-question-heading"
          className="reveal relative isolate space-y-6 rounded-md border border-foreground/15 bg-card px-4 pt-4 pb-6 shadow-[0_1px_0_rgb(0_0_0/0.03),0_14px_32px_-22px_rgb(30_30_40/0.45)] sm:px-7 sm:pt-5"
        >
          <header className="space-y-4">
            <div className="-mx-4 border-b border-margin/45 px-4 pb-3 sm:-mx-7 sm:px-7">
              <p className="font-display text-xl leading-snug tracking-[-0.01em]">
                {item.concept.name}
              </p>
              <p className="mt-0.5 font-mono text-[0.7rem] tracking-wide text-muted-foreground">
                Module {item.module.position}, {item.module.title}
                <span aria-hidden> · </span>
                <span className="sr-only">, </span>
                {item.topic.title}
              </p>
            </div>
            <p className="font-mono text-xs tracking-wide text-margin uppercase">
              {KIND_LABEL[item.kind]}
            </p>
            <h2 id="review-question-heading" ref={headingRef} tabIndex={-1} className="sr-only">
              Review question {answered + (shown ? 0 : 1)} of {items.length}: {item.concept.name}
            </h2>
            {inWorkspace ? null : (
              <div className="font-display text-2xl leading-snug tracking-[-0.015em]">
                <RichTextView value={item.rich.prompt} />
              </div>
            )}
            <PredictProgram item={item} />
          </header>

          {shown ? (
            <div aria-live="polite" className="space-y-8 border-t border-border pt-6">
              <AttemptResultView item={item} result={shown} tryNumber={1} />
              <Button ref={nextRef} type="button" size="lg" onClick={goNext} className="px-4">
                {isLast ? "See the summary" : "Next"}
                <span className="kbd ml-1 border-primary-foreground/30 bg-transparent text-primary-foreground/80">
                  Enter
                </span>
              </Button>
            </div>
          ) : inWorkspace && item.code ? (
            <ChallengeWorkspace
              activityId={item.activityId}
              code={item.code}
              prompt={<RichTextView value={item.rich.prompt} />}
              context="practice"
              rules={rules}
              onSubmit={(response) => submit(item, response)}
              pending={pending}
              error={error}
            />
          ) : (
            <QuestionForm
              item={item}
              draft={drafts.get(item.itemId) ?? ""}
              onDraftChange={(draft) => setDrafts((prev) => new Map(prev).set(item.itemId, draft))}
              onSubmit={(response) => submit(item, response)}
              pending={pending}
              error={error}
            />
          )}
        </article>
      </div>
    </div>
  );
}
