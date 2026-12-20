"use client";

import { useActionState, useId, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FieldError, FormMessage, fieldError } from "@/components/form-message";
import { IDLE, type ActionState } from "@/lib/action-state";
import { DEPTH_COPY, DEPTH_KEYS, type DepthKey } from "@/lib/depths";
import { LANGUAGE_LABEL, type CodeLanguage } from "@/lib/challenge";
import { cn } from "@/lib/utils";

/** The topic's stored code language, for the Edit topic setting. */
export type TopicCodeLanguage = {
  language: CodeLanguage | null;
  source: "detected" | "user" | null;
};

function CodeLanguageField({ id, value }: { id: string; value: TopicCodeLanguage }) {
  const chosen = value.source === "user" ? (value.language ?? "none") : "auto";
  const detected =
    value.source === "detected"
      ? value.language
        ? `Detected: ${LANGUAGE_LABEL[value.language]}`
        : "Detected: no code"
      : null;
  return (
    <div>
      <label htmlFor={`${id}-code`} className="mb-2 block text-sm font-semibold">
        Code language
      </label>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <select
          id={`${id}-code`}
          name="codeLanguage"
          defaultValue={chosen}
          aria-describedby={`${id}-code-hint`}
          className="h-10 rounded-lg border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <option value="auto">Detect from the sources</option>
          <option value="javascript">JavaScript</option>
          <option value="typescript">TypeScript</option>
          <option value="python">Python</option>
          <option value="none">None, no code challenges</option>
        </select>
        {detected ? <span className="text-sm text-muted-foreground">{detected}</span> : null}
      </div>
      <p id={`${id}-code-hint`} className="mt-1.5 text-sm text-muted-foreground">
        Quizzes and assessments include code challenges in this language. Your choice is kept when
        new sources are added.
      </p>
    </div>
  );
}

type TopicFormProps = {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>;
  defaults?: { title: string; depth: DepthKey; goal: string | null };
  submitLabel: string;
  pendingLabel: string;
  onCancel?: () => void;
  titleRef?: Ref<HTMLInputElement>;
  /** Edit only: shows the Code language setting. */
  codeLanguage?: TopicCodeLanguage;
};

export function TopicForm({
  action,
  defaults,
  submitLabel,
  pendingLabel,
  onCancel,
  titleRef,
  codeLanguage,
}: TopicFormProps) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const id = useId();
  const titleError = fieldError(state, "title");
  const depthError = fieldError(state, "depth");
  const goalError = fieldError(state, "goal");

  return (
    <form
      action={formAction}
      className="space-y-6"
      onKeyDown={(event) => {
        if (event.key === "Escape" && onCancel) onCancel();
      }}
    >
      <div>
        <label htmlFor={`${id}-title`} className="mb-2 block text-sm font-semibold">
          Title
        </label>
        <Input
          ref={titleRef}
          id={`${id}-title`}
          name="title"
          required
          maxLength={200}
          autoComplete="off"
          defaultValue={defaults?.title}
          placeholder="What do you want to understand?"
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? `${id}-title-error` : undefined}
          className="h-12 rounded-lg bg-card px-4 text-lg font-semibold tracking-[-0.01em] placeholder:font-normal placeholder:text-ink-muted focus-visible:ring-ring/30 md:text-lg"
        />
        <FieldError id={`${id}-title-error`} message={titleError} />
      </div>

      <fieldset aria-describedby={depthError ? `${id}-depth-error` : undefined}>
        <legend className="mb-2 text-sm font-semibold">Depth</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {DEPTH_KEYS.map((depth) => (
            <label
              key={depth}
              className={cn(
                "group relative cursor-pointer rounded-lg border-[1.5px] border-border bg-card p-3.5 transition-colors",
                "hover:border-primary/40 has-checked:border-primary has-checked:bg-teal-soft",
                "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
              )}
            >
              <input
                type="radio"
                name="depth"
                value={depth}
                defaultChecked={(defaults?.depth ?? "learn") === depth}
                className="sr-only"
              />
              <span className="flex items-center justify-between font-bold">
                {DEPTH_COPY[depth].label}
                <span
                  aria-hidden
                  className="size-3.5 rounded-full border-[1.5px] border-locked group-has-checked:border-[4px] group-has-checked:border-primary"
                />
              </span>
              <span className="mt-1 block text-sm leading-snug text-muted-foreground">
                {DEPTH_COPY[depth].blurb}
              </span>
            </label>
          ))}
        </div>
        <FieldError id={`${id}-depth-error`} message={depthError} />
      </fieldset>

      <div>
        <label htmlFor={`${id}-goal`} className="mb-2 block text-sm font-semibold">
          Goal <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Textarea
          id={`${id}-goal`}
          name="goal"
          maxLength={1000}
          rows={2}
          defaultValue={defaults?.goal ?? ""}
          placeholder="What should you be able to do when you are done?"
          aria-invalid={goalError ? true : undefined}
          aria-describedby={goalError ? `${id}-goal-error` : undefined}
          className="rounded-lg bg-card text-base focus-visible:ring-ring/30 md:text-base"
        />
        <FieldError id={`${id}-goal-error`} message={goalError} />
      </div>

      {codeLanguage ? <CodeLanguageField id={id} value={codeLanguage} /> : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? pendingLabel : submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" size="lg" onClick={onCancel}>
            Cancel <span className="kbd ml-1">Esc</span>
          </Button>
        ) : null}
        <FormMessage state={state} className="flex-1" />
      </div>
    </form>
  );
}
