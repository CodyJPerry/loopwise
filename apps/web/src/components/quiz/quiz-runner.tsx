"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ChallengeWorkspace } from "@/components/challenge/workspace";
import { AttemptResultView } from "@/components/quiz/attempt-result";
import { QuestionForm } from "@/components/quiz/question-form";
import { QuizSummary } from "@/components/quiz/quiz-summary";
import { PredictProgram } from "@/components/quiz/predict-output";
import { RichTextView } from "@/components/rich-text";
import {
  KIND_LABEL,
  TONE_BG,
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
};

type View = { kind: "question"; index: number } | { kind: "summary" };

export function QuizRunner({
  topicId,
  moduleId,
  items,
  exit,
  rules = DEFAULT_RULES,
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

  const progress = (
    <nav aria-label="Questions" className="flex flex-wrap gap-1.5">
      {items.map((it, i) => {
        const last = latest(results.get(it.activityId));
        const band = last ? scoreBand(last.score) : null;
        const current = i === index;
        return (
          <button
            key={it.activityId}
            type="button"
            onClick={() => goTo({ kind: "question", index: i })}
            disabled={pending}
            aria-current={current ? "step" : undefined}
            aria-label={`Question ${i + 1}${band ? `, ${band.label}` : ", not answered"}`}
            className={cn(
              "h-1.5 w-7 rounded-full transition-all",
              band ? TONE_BG[band.tone] : "bg-foreground/15 hover:bg-foreground/30",
              current && "outline-2 outline-offset-2 outline-foreground/60",
            )}
          />
        );
      })}
      <button
        type="button"
        onClick={() => goTo({ kind: "summary" })}
        disabled={pending}
        aria-current={view.kind === "summary" ? "step" : undefined}
        className={cn(
          "ml-2 font-mono text-[0.68rem] tracking-wide text-muted-foreground uppercase hover:text-foreground",
          view.kind === "summary" && "text-foreground",
        )}
      >
        Summary
      </button>
    </nav>
  );

  if (view.kind === "summary" || !item) {
    const concepts = summarizeByConcept(items, results);
    const answered = items.filter((it) => results.get(it.activityId)?.length).length;
    return (
      <div className="space-y-10">
        {progress}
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
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {progress}
      <article
        key={item.activityId}
        aria-labelledby="question-heading"
        className="reveal relative space-y-6"
      >
        <span className="marginalia top-1.5" aria-hidden>
          Q{index + 1}
        </span>
        <header className="space-y-2">
          <p className="font-mono text-xs tracking-wide text-margin uppercase">
            {KIND_LABEL[item.kind]}
            <span className="text-muted-foreground normal-case">
              {" "}
              · {index + 1} of {items.length} · {item.conceptNames.map((c) => c.name).join(", ")}
            </span>
            {item.beyondSource ? (
              <span className="ml-2 rounded-full border border-status-action/40 px-2 py-px text-[0.65rem] text-status-action">
                Beyond source
              </span>
            ) : null}
          </p>
          <h2 id="question-heading" ref={headingRef} tabIndex={-1} className="sr-only">
            Question {index + 1} of {items.length}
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
            <AttemptResultView item={item} result={shown} tryNumber={itemResults.length} />
            <div className="flex flex-wrap items-center gap-3">
              <Button ref={nextRef} type="button" size="lg" onClick={goNext} className="px-4">
                {isLast ? "See the summary" : "Next question"}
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
    </div>
  );
}
