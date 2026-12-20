"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ChallengeWorkspace } from "@/components/challenge/workspace";
import { QuestionForm } from "@/components/quiz/question-form";
import { PredictProgram } from "@/components/quiz/predict-output";
import { RichTextView } from "@/components/rich-text";
import { KIND_LABEL, type QuestionItem } from "@/lib/quiz";
import { DEFAULT_RULES, clearDraft, type ChallengeRules } from "@/lib/challenge";
import { cn } from "@/lib/utils";
import { answerAssessmentItemAction, submitAssessmentAction } from "@/server/actions/assessments";
import type { AttemptResponse } from "@/server/services/attempts";

/** An in-progress item: the learner view plus whether it already has a saved answer. Nothing else. */
export type SealedItem = QuestionItem & { answered: boolean };

type AssessmentRunnerProps = {
  topicId: string;
  moduleId: string;
  assessmentId: string;
  items: SealedItem[];
  /** Limits the code challenge workspace explains (server config). */
  rules?: ChallengeRules;
};

type View = { kind: "question"; index: number } | { kind: "hand-in" };

function firstOpen(items: SealedItem[], saved: Set<string>): number | null {
  const index = items.findIndex((it) => !saved.has(it.activityId));
  return index === -1 ? null : index;
}

/**
 * One question at a time. Answers are graded on the server as they are saved, but the client
 * only ever learns "Saved": no score, feedback or reveal reaches this component before submit.
 */
export function AssessmentRunner({
  topicId,
  moduleId,
  assessmentId,
  items,
  rules = DEFAULT_RULES,
}: AssessmentRunnerProps) {
  const router = useRouter();
  const [saved, setSaved] = useState(
    () => new Set(items.filter((it) => it.answered).map((it) => it.activityId)),
  );
  const [view, setView] = useState<View>(() => {
    const index = firstOpen(items, saved);
    return index === null ? { kind: "hand-in" } : { kind: "question", index };
  });
  const [drafts, setDrafts] = useState<Map<string, string>>(() => new Map());
  /** Answers saved in this visit, shown back so the learner sees what they handed in. */
  const [keptAnswers, setKeptAnswers] = useState<Map<string, AttemptResponse>>(() => new Map());
  const [errors, setErrors] = useState<Map<string, string>>(() => new Map());
  const [confirming, setConfirming] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const index = view.kind === "question" ? view.index : -1;
  const item = index >= 0 ? items[index] : undefined;
  const isSaved = item ? saved.has(item.activityId) : false;
  const allSaved = saved.size === items.length;

  const goTo = useCallback((next: View) => {
    setView(next);
    setConfirming(false);
    requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0 });
    });
  }, []);

  const goNext = useCallback(() => {
    // Skip ahead to the next unanswered question, wrapping round; hand in when none are left.
    const after = items.findIndex((it, i) => i > index && !saved.has(it.activityId));
    const next = after !== -1 ? after : firstOpen(items, saved);
    goTo(next === null ? { kind: "hand-in" } : { kind: "question", index: next });
  }, [goTo, index, items, saved]);

  useEffect(() => {
    if (isSaved) nextRef.current?.focus({ preventScroll: true });
  }, [isSaved, index]);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  function setEntry<T>(
    setter: React.Dispatch<React.SetStateAction<Map<string, T>>>,
    key: string,
    value?: T,
  ) {
    setter((prev) => {
      const next = new Map(prev);
      if (value === undefined) next.delete(key);
      else next.set(key, value);
      return next;
    });
  }

  function save(activityId: string, response: AttemptResponse) {
    setEntry(setErrors, activityId);
    startTransition(async () => {
      const result = await answerAssessmentItemAction(assessmentId, activityId, response);
      if (result.status === "error") {
        setEntry(setErrors, activityId, result.message);
        return; // the draft stays as typed
      }
      setSaved((prev) => new Set(prev).add(activityId));
      setEntry(setKeptAnswers, activityId, response);
      if ("code" in response) clearDraft(activityId); // saved answers are final
      setEntry(setDrafts, activityId);
    });
  }

  function handIn() {
    setSubmitError(null);
    startTransition(async () => {
      const result = await submitAssessmentAction(topicId, moduleId, assessmentId);
      if (result.status === "error") {
        setSubmitError(result.message);
        setConfirming(false);
        return;
      }
      router.refresh(); // the server page now renders the outcome
    });
  }

  const strip = (
    <nav aria-label="Questions" className="flex flex-wrap items-center gap-1.5">
      {items.map((it, i) => {
        const done = saved.has(it.activityId);
        const current = i === index;
        return (
          <button
            key={it.activityId}
            type="button"
            onClick={() => goTo({ kind: "question", index: i })}
            disabled={pending}
            aria-current={current ? "step" : undefined}
            aria-label={`Question ${i + 1}, ${done ? "saved" : "not answered"}`}
            className={cn(
              "h-1.5 w-7 rounded-full transition-all",
              done ? "bg-foreground/70" : "bg-foreground/15 hover:bg-foreground/30",
              current && "outline-2 outline-offset-2 outline-foreground/60",
            )}
          />
        );
      })}
      <button
        type="button"
        onClick={() => goTo({ kind: "hand-in" })}
        disabled={pending}
        aria-current={view.kind === "hand-in" ? "step" : undefined}
        className={cn(
          "ml-2 font-mono text-[0.68rem] tracking-wide text-muted-foreground uppercase hover:text-foreground",
          view.kind === "hand-in" && "text-foreground",
        )}
      >
        Hand in
      </button>
      <span className="ml-auto font-mono text-[0.7rem] text-muted-foreground" aria-live="polite">
        {saved.size} of {items.length} saved
      </span>
    </nav>
  );

  if (view.kind === "hand-in" || !item) {
    const missing = items.length - saved.size;
    return (
      <div className="space-y-10">
        {strip}
        <section aria-labelledby="hand-in-heading" className="reveal space-y-6">
          <h2
            id="hand-in-heading"
            ref={headingRef}
            tabIndex={-1}
            className="font-display text-3xl tracking-[-0.02em] outline-none"
          >
            {allSaved ? "Ready to hand in" : "Not finished yet"}
          </h2>
          <ol className="divide-y divide-border border-y border-border">
            {items.map((it, i) => (
              <li key={it.activityId} className="flex items-baseline gap-4 py-2.5">
                <span className="w-8 font-mono text-xs text-muted-foreground">Q{i + 1}</span>
                <button
                  type="button"
                  onClick={() => goTo({ kind: "question", index: i })}
                  className="min-w-0 flex-1 truncate text-left hover:underline"
                >
                  {KIND_LABEL[it.kind]}: {it.conceptNames.map((c) => c.name).join(", ")}
                </button>
                <span
                  className={cn(
                    "font-mono text-[0.7rem] tracking-wide uppercase",
                    saved.has(it.activityId) ? "text-foreground" : "text-margin",
                  )}
                >
                  {saved.has(it.activityId) ? "Saved" : "To answer"}
                </span>
              </li>
            ))}
          </ol>

          {allSaved ? (
            confirming ? (
              <div
                role="alertdialog"
                aria-labelledby="confirm-text"
                onKeyDown={(e) => {
                  if (e.key === "Escape") setConfirming(false);
                }}
                className="space-y-3 rounded-md border border-foreground/20 bg-card px-5 py-4"
              >
                <p id="confirm-text" className="text-lg">
                  Hand in now? Answers are final, and you will see every score and the model answers
                  straight after.
                </p>
                <div className="flex flex-wrap gap-3">
                  <Button
                    ref={confirmRef}
                    type="button"
                    size="lg"
                    className="px-4"
                    onClick={handIn}
                    disabled={pending}
                  >
                    {pending ? "Scoring..." : "Yes, hand it in"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="lg"
                    onClick={() => setConfirming(false)}
                    disabled={pending}
                  >
                    Keep it open
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" size="lg" className="px-4" onClick={() => setConfirming(true)}>
                Hand in the assessment
              </Button>
            )
          ) : (
            <div className="space-y-3">
              <p className="text-muted-foreground">
                {missing} {missing === 1 ? "question still needs" : "questions still need"} an
                answer before you can hand in.
              </p>
              <Button type="button" size="lg" className="px-4" onClick={goNext}>
                Go to the next unanswered question
              </Button>
            </div>
          )}
          {submitError ? (
            <p role="alert" className="text-destructive italic">
              {submitError}
            </p>
          ) : null}
        </section>
      </div>
    );
  }

  const kept = keptAnswers.get(item.activityId);
  const inWorkspace = item.kind === "code_challenge" && item.code !== undefined && !isSaved;
  return (
    <div className="space-y-10">
      {strip}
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

        {isSaved ? (
          <div aria-live="polite" className="space-y-6 border-t border-border pt-6">
            <p className="flex items-baseline gap-2 text-lg">
              <span aria-hidden className="font-mono">
                ✓
              </span>
              <span>
                <span className="font-display">Saved.</span>{" "}
                <span className="text-muted-foreground">Scores stay sealed until you hand in.</span>
              </span>
            </p>
            {kept ? (
              <div>
                <p className="mb-1 font-mono text-[0.68rem] tracking-wide text-muted-foreground uppercase">
                  Your answer
                </p>
                {"code" in kept ? (
                  <div className="space-y-3">
                    <pre className="overflow-x-auto rounded-md border border-border bg-card px-4 py-3 font-mono text-[0.8rem] leading-relaxed text-muted-foreground">
                      <code>{kept.code}</code>
                    </pre>
                    <p className="border-l-2 border-border pl-4 whitespace-pre-wrap text-muted-foreground">
                      {kept.explanation}
                    </p>
                  </div>
                ) : "output" in kept ? (
                  <pre className="overflow-x-auto rounded-md border border-border bg-card px-4 py-3 font-mono text-[0.82rem] leading-6 text-muted-foreground">
                    {kept.output}
                  </pre>
                ) : (
                  <p className="border-l-2 border-border pl-4 whitespace-pre-wrap text-muted-foreground">
                    {"text" in kept
                      ? kept.text
                      : (item.options?.find((o) => o.index === kept.optionIndex)?.text ?? "")}
                  </p>
                )}
              </div>
            ) : null}
            <Button ref={nextRef} type="button" size="lg" onClick={goNext} className="px-4">
              {allSaved ? "Go to hand in" : "Next question"}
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
            context="assessment"
            rules={rules}
            onSubmit={(response) => save(item.activityId, response)}
            pending={pending}
            error={errors.get(item.activityId) ?? null}
            labels={{ submit: "Save answer", pending: "Saving..." }}
          />
        ) : (
          <QuestionForm
            item={item}
            draft={drafts.get(item.activityId) ?? ""}
            onDraftChange={(draft) => setEntry(setDrafts, item.activityId, draft)}
            onSubmit={(response) => save(item.activityId, response)}
            pending={pending}
            error={errors.get(item.activityId) ?? null}
            labels={{ submit: "Save answer", pending: "Saving..." }}
          />
        )}
      </article>
    </div>
  );
}
