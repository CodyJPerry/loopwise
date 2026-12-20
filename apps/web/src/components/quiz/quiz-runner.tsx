"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ChallengeWorkspace } from "@/components/challenge/workspace";
import { AttemptResultView } from "@/components/quiz/attempt-result";
import { FocusBar, type SegmentState } from "@/components/coach/focus-bar";
import { FOCUS_COLUMN, PROMPT_TEXT, QuestionJump, QuestionMeta } from "@/components/quiz/focus";
import { QuestionForm } from "@/components/quiz/question-form";
import { QuizSummary } from "@/components/quiz/quiz-summary";
import { PredictProgram } from "@/components/quiz/predict-output";
import { RichTextView } from "@/components/rich-text";
import {
  KIND_LABEL,
  firstUnanswered,
  latest,
  scoreBand,
  summarizeByConcept,
  type RichLearnerItem,
} from "@/lib/quiz";
import { DEFAULT_RULES, type ChallengeRules } from "@/lib/challenge";
import { cn } from "@/lib/utils";
import { submitAttemptAction } from "@/server/actions/attempts";
import type { AttemptResponse } from "@/server/services/attempts";

type QuizRunnerProps = {
  topicId: string;
  moduleId: string;
  items: RichLearnerItem[];
  /** Where the summary sends the learner next. Defaults to the module page. */
  exit?: { href: string; label: string };
  /** Limits the code challenge workspace explains (server config). */
  rules?: ChallengeRules;
  /** The page's h1, shown small under the focus bar ("Module 1 quiz: Where variables live"). */
  title?: string;
  /** Wording of the Exit link in the focus bar. */
  exitLabel?: string;
};

type View = { kind: "question"; index: number } | { kind: "summary" };

export function QuizRunner({
  topicId,
  moduleId,
  items,
  exit,
  rules = DEFAULT_RULES,
  title,
  exitLabel = "Exit",
}: QuizRunnerProps) {
  const exitLink = exit ?? {
    href: `/topics/${topicId}/modules/${moduleId}#section-2`,
    label: "Back to the module",
  };
  // Results are owned here after mount; server re-renders (revalidation) must not reset them.
  const [results, setResults] = useState(
    () => new Map(items.map((item) => [item.activityId, item.attempts])),
  );
  const [view, setView] = useState<View>(() => {
    const index = firstUnanswered(items, results);
    return index === null ? { kind: "summary" } : { kind: "question", index };
  });
  const [retrying, setRetrying] = useState<Set<string>>(() => new Set());
  const [drafts, setDrafts] = useState<Map<string, string>>(() => new Map());
  const [errors, setErrors] = useState<Map<string, string>>(() => new Map());
  const [pending, startTransition] = useTransition();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const index = view.kind === "question" ? view.index : -1;
  const item = index >= 0 ? items[index] : undefined;
  const itemResults = item ? (results.get(item.activityId) ?? []) : [];
  const shown = item && !retrying.has(item.activityId) ? latest(itemResults) : undefined;
  const isLast = index === items.length - 1;
  /** A code challenge being worked on: its prompt moves into the workspace sheet. */
  const inWorkspace = item?.kind === "code_challenge" && item.code !== undefined && !shown;

  const goTo = useCallback((next: View) => {
    setView(next);
    requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    });
  }, []);

  const goNext = useCallback(() => {
    goTo(isLast ? { kind: "summary" } : { kind: "question", index: index + 1 });
  }, [goTo, index, isLast]);

  // After grading, park focus on "Next" so a plain Enter moves on.
  useEffect(() => {
    if (shown) nextRef.current?.focus({ preventScroll: true });
  }, [shown]);

  function setMapEntry<T>(
    setter: React.Dispatch<React.SetStateAction<Map<string, T>>>,
    key: string,
    value: T | undefined,
  ) {
    setter((prev) => {
      const next = new Map(prev);
      if (value === undefined) next.delete(key);
      else next.set(key, value);
      return next;
    });
  }

  function submit(activityId: string, response: AttemptResponse) {
    setMapEntry(setErrors, activityId, undefined);
    startTransition(async () => {
      const outcome = await submitAttemptAction(topicId, moduleId, activityId, response);
      if (outcome.status === "error") {
        setMapEntry(setErrors, activityId, outcome.message);
        return; // the draft stays as typed
      }
      setResults((prev) =>
        new Map(prev).set(activityId, [...(prev.get(activityId) ?? []), outcome.result]),
      );
      setRetrying((prev) => {
        const next = new Set(prev);
        next.delete(activityId);
        return next;
      });
      setMapEntry(setDrafts, activityId, undefined);
    });
  }

  function tryAgain(activityId: string) {
    setRetrying((prev) => new Set(prev).add(activityId));
  }

  const states: SegmentState[] = items.map((it, i) =>
    i === index ? "current" : results.get(it.activityId)?.length ? "done" : "todo",
  );
  const top = (
    <>
      <FocusBar exit={{ href: exitLink.href, label: exitLabel }} segments={states} />
      {title ? <h1 className="text-sm font-semibold text-muted-foreground">{title}</h1> : null}
    </>
  );
  const jump = (
    <QuestionJump
      states={states}
      disabled={pending}
      onSelect={(i) => goTo({ kind: "question", index: i })}
      labelFor={(i) => {
        const last = latest(results.get(items[i]!.activityId));
        return `Question ${i + 1}${last ? `, ${scoreBand(last.score).label}` : ", not answered"}`;
      }}
      end={{
        label: "Summary",
        current: view.kind === "summary",
        onSelect: () => goTo({ kind: "summary" }),
      }}
    />
  );

  if (view.kind === "summary" || !item) {
    const concepts = summarizeByConcept(items, results);
    const answered = items.filter((it) => results.get(it.activityId)?.length).length;
    return (
      <div className={cn(FOCUS_COLUMN, "space-y-8")}>
        {top}
        <h2 ref={headingRef} tabIndex={-1} className="sr-only">
          Summary
        </h2>
        <QuizSummary
          exit={exitLink}
          concepts={concepts}
          answered={answered}
          total={items.length}
          onReview={() => goTo({ kind: "question", index: 0 })}
        />
        {jump}
      </div>
    );
  }

  return (
    <div className={cn(FOCUS_COLUMN, "space-y-6")}>
      {top}
      <article
        key={item.activityId}
        aria-labelledby="question-heading"
        className="reveal space-y-6"
      >
        <header className="space-y-4">
          <QuestionMeta
            concepts={item.conceptNames.map((c) => c.name)}
            detail={KIND_LABEL[item.kind]}
            aside={
              item.beyondSource ? (
                <span className="rounded-full bg-status-action/10 px-2.5 py-1 font-semibold text-status-action">
                  Beyond source
                </span>
              ) : null
            }
          />
          <h2 id="question-heading" ref={headingRef} tabIndex={-1} className="sr-only">
            Question {index + 1} of {items.length}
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
            <AttemptResultView item={item} result={shown} tryNumber={itemResults.length} />
            <div className="flex flex-wrap items-center gap-3">
              <Button ref={nextRef} type="button" size="lg" onClick={goNext}>
                {isLast ? "See the summary" : "Next"}
                <span className="kbd ml-1 border-primary-foreground/30 bg-transparent text-primary-foreground/80">
                  Enter
                </span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="lg"
                onClick={() => tryAgain(item.activityId)}
              >
                Try again
              </Button>
            </div>
          </div>
        ) : inWorkspace && item.code ? (
          <ChallengeWorkspace
            activityId={item.activityId}
            code={item.code}
            prompt={<RichTextView value={item.rich.prompt} />}
            context="practice"
            rules={rules}
            onSubmit={(response) => submit(item.activityId, response)}
            pending={pending}
            error={errors.get(item.activityId) ?? null}
          />
        ) : (
          <QuestionForm
            item={item}
            draft={drafts.get(item.activityId) ?? ""}
            onDraftChange={(draft) => setMapEntry(setDrafts, item.activityId, draft)}
            onSubmit={(response) => submit(item.activityId, response)}
            pending={pending}
            error={errors.get(item.activityId) ?? null}
          />
        )}
      </article>
      <div className="border-t border-border pt-5">{jump}</div>
    </div>
  );
}
