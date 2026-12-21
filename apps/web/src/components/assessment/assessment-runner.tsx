"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ChallengeWorkspace } from "@/components/challenge/workspace";
import { FocusBar, type SegmentState } from "@/components/coach/focus-bar";
import { StatusPill } from "@/components/coach/status-pill";
import { FOCUS_COLUMN, PROMPT_TEXT, QuestionJump, QuestionMeta } from "@/components/quiz/focus";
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
  /** The page's h1, shown small under the focus bar. */
  title?: string;
  /** Where Exit goes. Defaults to the module page's assessment section. */
  exit?: { href: string; label: string };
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
  title,
  exit = {
    href: `/topics/${topicId}/modules/${moduleId}#section-3`,
    label: "Exit assessment",
  },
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

  const states: SegmentState[] = items.map((it, i) =>
    i === index ? "current" : saved.has(it.activityId) ? "done" : "todo",
  );
  const top = (
    <>
      <FocusBar
        exit={exit}
        segments={states}
        position={view.kind === "hand-in" ? saved.size : undefined}
      />
      {title ? <h1 className="text-sm font-semibold text-muted-foreground">{title}</h1> : null}
    </>
  );
  const jump = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-5">
      <QuestionJump
        states={states}
        disabled={pending}
        onSelect={(i) => goTo({ kind: "question", index: i })}
        labelFor={(i) =>
          `Question ${i + 1}, ${saved.has(items[i]!.activityId) ? "saved" : "not answered"}`
        }
        end={{
          label: "Hand in",
          current: view.kind === "hand-in",
          onSelect: () => goTo({ kind: "hand-in" }),
        }}
      />
      <span className="ml-auto text-[0.8125rem] text-muted-foreground" aria-live="polite">
        {saved.size} of {items.length} saved
      </span>
    </div>
  );

  if (view.kind === "hand-in" || !item) {
    const missing = items.length - saved.size;
    return (
      <div className={cn(FOCUS_COLUMN, "space-y-6")}>
        {top}
        <section
          aria-labelledby="hand-in-heading"
          className="reveal space-y-5 rounded-xl border border-border bg-card p-5 sm:p-6"
        >
          <h2
            id="hand-in-heading"
            ref={headingRef}
            tabIndex={-1}
            className="text-[1.875rem] leading-tight font-extrabold tracking-[-0.03em] outline-none"
          >
            {allSaved ? "Ready to hand in" : "Not finished yet"}
          </h2>
          <ol className="divide-y divide-border border-y border-border">
            {items.map((it, i) => (
              <li key={it.activityId} className="flex items-center gap-3 py-2.5 text-[0.9375rem]">
                <span className="w-6 text-[0.8125rem] font-bold text-muted-foreground tabular-nums">
                  {i + 1}
                </span>
                <button
                  type="button"
                  onClick={() => goTo({ kind: "question", index: i })}
                  className="min-w-0 flex-1 truncate text-left hover:text-primary hover:underline"
                >
                  {KIND_LABEL[it.kind]}: {it.conceptNames.map((c) => c.name).join(", ")}
                </button>
                {saved.has(it.activityId) ? (
                  <StatusPill status="mastered" label="Saved" />
                ) : (
                  <StatusPill status="open" label="To answer" />
                )}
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
                className="space-y-3 rounded-[0.875rem] border-[1.5px] border-primary bg-teal-soft px-5 py-4"
              >
                <p id="confirm-text" className="text-[0.9375rem] font-semibold">
                  Hand in now? Answers are final, and you will see every score and the model answers
                  straight after.
                </p>
                <div className="flex flex-wrap gap-3">
                  <Button
                    ref={confirmRef}
                    type="button"
                    size="lg"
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
              <Button type="button" size="lg" onClick={() => setConfirming(true)}>
                Hand in the assessment
              </Button>
            )
          ) : (
            <div className="space-y-3">
              <p className="text-muted-foreground">
                {missing} {missing === 1 ? "question still needs" : "questions still need"} an
                answer before you can hand in.
              </p>
              <Button type="button" size="lg" onClick={goNext}>
                Go to the next unanswered question
              </Button>
            </div>
          )}
          {submitError ? (
            <p role="alert" className="text-sm text-destructive">
              {submitError}
            </p>
          ) : null}
        </section>
        {jump}
      </div>
    );
  }

  const kept = keptAnswers.get(item.activityId);
  const inWorkspace = item.kind === "code_challenge" && item.code !== undefined && !isSaved;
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

        {isSaved ? (
          <div
            aria-live="polite"
            className="space-y-5 rounded-xl border border-border bg-card p-5 sm:p-6"
          >
            <p className="flex flex-wrap items-center gap-2.5 text-[0.9375rem]">
              <StatusPill status="mastered" label="Saved" />
              <span className="text-muted-foreground">Scores stay sealed until you hand in.</span>
            </p>
            {kept ? (
              <div>
                <p className="mb-1.5 text-[0.8125rem] font-bold">Your answer</p>
                {"code" in kept ? (
                  <div className="space-y-3">
                    <pre className="overflow-x-auto rounded-[0.875rem] border border-border bg-background px-4 py-3 font-mono text-[0.8rem] leading-relaxed text-muted-foreground">
                      <code>{kept.code}</code>
                    </pre>
                    <p className="border-l-2 border-teal-soft pl-4 whitespace-pre-wrap text-muted-foreground">
                      {kept.explanation}
                    </p>
                  </div>
                ) : "output" in kept ? (
                  <pre className="overflow-x-auto rounded-[0.875rem] border border-border bg-background px-4 py-3 font-mono text-[0.82rem] leading-6 text-muted-foreground">
                    {kept.output}
                  </pre>
                ) : (
                  <p className="border-l-2 border-teal-soft pl-4 whitespace-pre-wrap text-muted-foreground">
                    {"text" in kept
                      ? kept.text
                      : "optionIndexes" in kept
                        ? (item.options ?? [])
                            .filter((o) => kept.optionIndexes.includes(o.index))
                            .map((o) => o.text)
                            .join("; ")
                        : (item.options?.find((o) => o.index === kept.optionIndex)?.text ?? "")}
                  </p>
                )}
              </div>
            ) : null}
            <Button ref={nextRef} type="button" size="lg" onClick={goNext}>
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
      {jump}
    </div>
  );
}
