"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ChallengeWorkspace } from "@/components/challenge/workspace";
import { AttemptResultView } from "@/components/quiz/attempt-result";
import { PredictProgram } from "@/components/quiz/predict-output";
import { FocusBar, type SegmentState } from "@/components/coach/focus-bar";
import { FOCUS_COLUMN, PROMPT_TEXT, QuestionMeta } from "@/components/quiz/focus";
import { QuestionForm } from "@/components/quiz/question-form";
import { RichTextView } from "@/components/rich-text";
import { ReviewSummaryView, type SummaryContext } from "@/components/review/review-summary";
import { DEFAULT_RULES, type ChallengeRules } from "@/lib/challenge";
import { KIND_LABEL, type QuestionItem, type RichAttemptResult } from "@/lib/quiz";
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
  /** The page's h1 (visually hidden: the question is the visible heading). */
  title?: string;
  /** Where the focus bar's Exit goes. Defaults to Today. */
  exit?: { href: string; label: string };
};

const firstOpen = (items: ReviewRunnerItem[], results: Map<string, RichAttemptResult>) =>
  items.findIndex((item) => !results.has(item.itemId));

export function ReviewRunner({
  sessionId,
  items,
  initialSummary,
  context,
  rules = DEFAULT_RULES,
  title = "Review",
  exit = { href: "/", label: "Exit review" },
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

  const states: SegmentState[] = items.map((it, i) =>
    results.has(it.itemId) ? "done" : i === index ? "current" : "todo",
  );
  const top = (
    <>
      <FocusBar
        exit={exit}
        segments={states}
        position={shown ? answered : Math.min(answered + 1, items.length)}
      />
      <h1 className="sr-only">{title}</h1>
    </>
  );

  if (!item) {
    return (
      <div className={cn(FOCUS_COLUMN, "space-y-6")}>
        {top}
        <h2 ref={headingRef} tabIndex={-1} className="sr-only">
          Session summary
        </h2>
        {summary ? (
          <ReviewSummaryView summary={summary} items={items} context={context} />
        ) : (
          // Every item answered but the session never closed (rare): close it by hand.
          <div className="space-y-3 rounded-xl border border-border bg-card p-5 sm:p-6">
            <p className="text-[1.3125rem] font-bold">Every question is answered.</p>
            <Button type="button" size="lg" onClick={finish} disabled={pending}>
              {pending ? "Closing..." : "See the summary"}
            </Button>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  const isLast = remaining === 0;

  return (
    <div className={cn(FOCUS_COLUMN, "space-y-6")}>
      {top}
      <article
        key={item.itemId}
        aria-labelledby="review-question-heading"
        className="reveal space-y-6"
      >
        <header className="space-y-4">
          <QuestionMeta
            concepts={[item.concept.name]}
            detail={
              <>
                {item.topic.title}, module {item.module.position}
                <span className="sr-only">, {item.module.title}</span>
              </>
            }
            aside={KIND_LABEL[item.kind]}
          />
          <h2 id="review-question-heading" ref={headingRef} tabIndex={-1} className="sr-only">
            Review question {answered + (shown ? 0 : 1)} of {items.length}: {item.concept.name}
          </h2>
          {inWorkspace ? null : (
            <div className={PROMPT_TEXT}>
              <RichTextView value={item.rich.prompt} />
            </div>
          )}
          <PredictProgram item={item} />
        </header>

        {shown ? (
          <div
            aria-live="polite"
            className="space-y-6 rounded-xl border border-border bg-card p-5 sm:p-6"
          >
            <AttemptResultView item={item} result={shown} tryNumber={1} />
            <Button ref={nextRef} type="button" size="lg" onClick={goNext}>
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
  );
}
