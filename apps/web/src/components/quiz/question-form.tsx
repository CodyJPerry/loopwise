"use client";

import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ANSWER_MAX } from "@/lib/quiz";
import { RichTextView } from "@/components/rich-text";
import { PredictAnswer } from "@/components/quiz/predict-output";
import { cn } from "@/lib/utils";
import type { AttemptResponse } from "@/server/services/attempts";
import type { QuestionItem } from "@/lib/quiz";

const HINT: Record<QuestionItem["kind"], string> = {
  multiple_choice: "Choose one answer.",
  short_answer: "Answer in a sentence or two, from memory.",
  explain_why: "Explain the reasoning, not just the result.",
  predict: "Say what happens, then why.",
  apply: "Work it through as if you were doing it for real.",
  code_challenge: "Write the code, then explain why it works.",
  predict_output: "Type exactly what the program prints, one line per printed line.",
};

type QuestionFormProps = {
  item: QuestionItem;
  /** Written answer text, or the chosen option index as a string. Owned by the parent. */
  draft: string;
  onDraftChange: (draft: string) => void;
  onSubmit: (response: AttemptResponse) => void;
  pending: boolean;
  error: string | null;
  /** Button wording. The assessment says "Save answer", since nothing is shown back. */
  labels?: { submit: string; pending: string };
};

const noSubscribe = () => () => {};
/** Server render says "Ctrl"; the client corrects it after hydration without a mismatch. */
function useIsMac(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => /Mac|iPhone|iPad/.test(navigator.platform),
    () => false,
  );
}

export function QuestionForm({
  item,
  draft,
  onDraftChange,
  onSubmit,
  pending,
  error,
  labels,
}: QuestionFormProps) {
  const id = useId();
  const isMac = useIsMac();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const firstOptionRef = useRef<HTMLInputElement>(null);
  const isChoice = item.kind === "multiple_choice";
  const predict = item.kind === "predict_output" ? item.predict : undefined;
  /** Graded by rule, instantly: no "Claude is reading" wait. */
  const instant = isChoice || predict !== undefined;
  const trimmed = draft.trim();
  const tooLong = draft.length > ANSWER_MAX;
  const canSubmit = !pending && (isChoice ? draft !== "" : trimmed.length > 0 && !tooLong);

  useEffect(() => {
    (isChoice ? firstOptionRef.current : textRef.current)?.focus({ preventScroll: true });
  }, [item.activityId, isChoice]);

  function submit() {
    if (!canSubmit) return;
    // predict_output sends the raw text: leading spaces on the first line are part of the output.
    onSubmit(
      isChoice ? { optionIndex: Number(draft) } : predict ? { output: draft } : { text: trimmed },
    );
  }

  // Number keys pick an option; anywhere in the form, Cmd/Ctrl+Enter submits.
  function onKeyDown(event: React.KeyboardEvent<HTMLFormElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
      return;
    }
    if (isChoice && /^[1-9]$/.test(event.key) && !event.metaKey && !event.ctrlKey) {
      const index = Number(event.key) - 1;
      if (item.options?.some((o) => o.index === index)) {
        event.preventDefault();
        onDraftChange(String(index));
      }
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={onKeyDown}
      aria-busy={pending}
      className="space-y-4"
    >
      {isChoice ? (
        <fieldset disabled={pending} className="space-y-2">
          <legend className="sr-only">Choose one answer</legend>
          {item.options?.map((option, i) => (
            <label
              key={option.index}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-[0.875rem] border border-border bg-card px-4 py-3.5 text-[0.9375rem] transition-colors motion-reduce:transition-none",
                "hover:border-primary/50 has-checked:border-[1.5px] has-checked:border-primary has-checked:bg-teal-soft",
                "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
              )}
            >
              <input
                ref={i === 0 ? firstOptionRef : undefined}
                type="radio"
                name={`${id}-option`}
                value={option.index}
                checked={draft === String(option.index)}
                onChange={() => onDraftChange(String(option.index))}
                className="sr-only"
              />
              <span className="kbd mt-0.5 shrink-0">{i + 1}</span>
              <span className="min-w-0 flex-1">
                {item.rich.options?.[i] ? (
                  <RichTextView value={item.rich.options[i]} inline />
                ) : (
                  option.text
                )}
              </span>
            </label>
          ))}
        </fieldset>
      ) : predict ? (
        <PredictAnswer
          id={`${id}-answer`}
          ref={textRef}
          value={draft}
          onChange={onDraftChange}
          lineCount={predict.lineCount}
          language={predict.language}
          readOnly={pending}
          invalid={tooLong}
          describedBy={`${id}-count`}
        />
      ) : (
        <div>
          <label htmlFor={`${id}-answer`} className="mb-2 block text-sm font-semibold">
            {HINT[item.kind]}
          </label>
          <Textarea
            ref={textRef}
            id={`${id}-answer`}
            name="answer"
            rows={6}
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            readOnly={pending}
            aria-invalid={tooLong ? true : undefined}
            aria-describedby={`${id}-count`}
            className="max-h-[28rem] rounded-[0.875rem] border-[1.5px] bg-card px-4 py-3 text-base leading-relaxed focus-visible:border-primary md:text-base"
          />
          <p
            id={`${id}-count`}
            className={cn(
              "mt-1 text-right text-xs tabular-nums",
              tooLong ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {draft.length.toLocaleString()} / {ANSWER_MAX.toLocaleString()}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={!canSubmit}>
          {pending ? (
            <>
              <span
                aria-hidden
                className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
              />
              {labels?.pending ?? (instant ? "Checking..." : "Grading...")}
            </>
          ) : (
            (labels?.submit ?? (instant ? "Check" : "Submit answer"))
          )}
        </Button>
        <span className="text-[0.8125rem] text-muted-foreground">
          <span className="kbd">{isMac ? "⌘" : "Ctrl"}</span> <span className="kbd">Enter</span>
          {isChoice ? (
            <>
              {" "}
              or pick with <span className="kbd">1</span> to{" "}
              <span className="kbd">{item.options?.length ?? 4}</span>
            </>
          ) : null}
        </span>
        {instant && !labels ? (
          <span className="text-[0.8125rem] text-muted-foreground sm:ml-auto">
            Checked instantly, no waiting on Claude
          </span>
        ) : null}
      </div>
      {pending && !instant ? (
        <p role="status" className="text-sm text-muted-foreground">
          Claude is reading your answer against the rubric. A few seconds.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
          {isChoice ? null : " Your answer is still here."}
        </p>
      ) : null}
    </form>
  );
}
