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
  multi_select: "Select all that apply.",
  short_answer: "Answer in a sentence or two, from memory.",
  explain_why: "Explain the reasoning, not just the result.",
  predict: "Say what happens, then why.",
  apply: "Work it through as if you were doing it for real.",
  code_challenge: "Write the code, then explain why it works.",
  predict_output: "Type exactly what the program prints, one line per printed line.",
};

/** multi_select drafts are the ticked option indexes, sorted, joined with commas ("0,2"). */
export function parsePicks(draft: string): number[] {
  if (draft.trim() === "") return [];
  return [...new Set(draft.split(",").map(Number))]
    .filter((n) => Number.isInteger(n) && n >= 0)
    .toSorted((a, b) => a - b);
}

/** Ticks or unticks one option in a multi_select draft. */
export function togglePick(draft: string, index: number): string {
  const picks = parsePicks(draft);
  const next = picks.includes(index) ? picks.filter((p) => p !== index) : [...picks, index];
  return next.toSorted((a, b) => a - b).join(",");
}

type QuestionFormProps = {
  item: QuestionItem;
  /**
   * Written answer text, the chosen option index as a string, or for select-all the ticked
   * indexes joined with commas. Owned by the parent.
   */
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
  const isMulti = item.kind === "multi_select";
  /** Either option list: number keys pick (or tick) and the first option takes focus. */
  const hasOptions = isChoice || isMulti;
  const predict = item.kind === "predict_output" ? item.predict : undefined;
  /** Graded by rule, instantly: no "Claude is reading" wait. */
  const instant = hasOptions || predict !== undefined;
  const picks = isMulti ? parsePicks(draft) : [];
  const trimmed = draft.trim();
  const tooLong = draft.length > ANSWER_MAX;
  const canSubmit =
    !pending &&
    (isMulti ? picks.length > 0 : isChoice ? draft !== "" : trimmed.length > 0 && !tooLong);

  useEffect(() => {
    (hasOptions ? firstOptionRef.current : textRef.current)?.focus({ preventScroll: true });
  }, [item.activityId, hasOptions]);

  function submit() {
    if (!canSubmit) return;
    // predict_output sends the raw text: leading spaces on the first line are part of the output.
    onSubmit(
      isMulti
        ? { optionIndexes: picks }
        : isChoice
          ? { optionIndex: Number(draft) }
          : predict
            ? { output: draft }
            : { text: trimmed },
    );
  }

  // Number keys pick an option; anywhere in the form, Cmd/Ctrl+Enter submits.
  function onKeyDown(event: React.KeyboardEvent<HTMLFormElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
      return;
    }
    if (hasOptions && /^[1-9]$/.test(event.key) && !event.metaKey && !event.ctrlKey) {
      const index = Number(event.key) - 1;
      if (item.options?.some((o) => o.index === index)) {
        event.preventDefault();
        onDraftChange(isMulti ? togglePick(draft, index) : String(index));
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
      ) : isMulti ? (
        <fieldset disabled={pending} className="space-y-2" aria-describedby={`${id}-picked`}>
          <legend className="mb-2 text-sm font-semibold">{HINT.multi_select}</legend>
          {item.options?.map((option, i) => {
            const ticked = picks.includes(option.index);
            return (
              <label
                key={option.index}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-[0.875rem] border border-border bg-card px-4 py-3.5 text-[0.9375rem] transition-colors motion-reduce:transition-none",
                  "hover:border-primary/50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
                  // From state, not :has(:checked): keyboard toggles must restyle every card at once.
                  ticked && "border-[1.5px] border-primary bg-teal-soft",
                )}
              >
                <input
                  ref={i === 0 ? firstOptionRef : undefined}
                  type="checkbox"
                  name={`${id}-option`}
                  value={option.index}
                  checked={ticked}
                  onChange={() => onDraftChange(togglePick(draft, option.index))}
                  className="sr-only"
                />
                {/* A square box, so it reads as "tick any" rather than "choose one". */}
                <span
                  aria-hidden
                  className={cn(
                    "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[0.3rem] border-[1.5px] text-[0.75rem] font-bold leading-none",
                    ticked
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-locked bg-card",
                  )}
                >
                  {ticked ? "✓" : ""}
                </span>
                <span className="kbd mt-0.5 shrink-0">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  {item.rich.options?.[i] ? (
                    <RichTextView value={item.rich.options[i]} inline />
                  ) : (
                    option.text
                  )}
                </span>
              </label>
            );
          })}
          <p id={`${id}-picked`} aria-live="polite" className="text-xs text-muted-foreground">
            {picks.length === 0
              ? "Nothing ticked yet. More than one can be right."
              : `${picks.length} ticked.`}
          </p>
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
          {hasOptions ? (
            <>
              {" "}
              or {isMulti ? "tick" : "pick"} with <span className="kbd">1</span> to{" "}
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
          {hasOptions ? null : " Your answer is still here."}
        </p>
      ) : null}
    </form>
  );
}
