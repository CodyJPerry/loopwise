"use client";

import { startTransition, useActionState, useId, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Globe, Sparkles } from "lucide-react";
import { FieldError, FormMessage } from "@/components/form-message";
import { FIELD, LABEL, TEXTAREA } from "@/components/programs/program-fields";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { PROGRAM_DEPTHS, type ProgramDepth } from "@/lib/course-state";
import {
  INTAKE_HOURS_PER_WEEK_MAX,
  INTAKE_KNOWS_MAX_LENGTH,
  INTAKE_PURPOSE_NOTE_MAX_LENGTH,
  INTAKE_PURPOSES,
  type IntakePurpose,
} from "@/lib/program-draft";
import { PROGRAM_DEPTH_COPY, depthHours } from "@/lib/program-view";
import { SUBJECT_MAX_LENGTH, displaySubject } from "@/lib/subjects";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { cn } from "@/lib/utils";
import { createDraftAction } from "@/server/actions/program-drafts";

const PURPOSE_LABEL: Record<IntakePurpose, string> = {
  job: "Job",
  project: "Project",
  curiosity: "Curiosity",
  other: "Other",
};

const CARD =
  "cursor-pointer rounded-lg border-[1.5px] border-border bg-card p-3.5 transition-colors hover:border-primary/40 has-checked:border-primary has-checked:bg-teal-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring";
const PILL =
  "inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border bg-card px-4 text-sm font-semibold transition-colors hover:border-primary/40 has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring";

/** "Step 1 of 2" with a two-segment bar. */
export function WizardSteps({ step }: { step: 1 | 2 }) {
  return (
    <div className="flex items-center gap-3" aria-label={`Step ${step} of 2`}>
      <ol className="flex gap-1.5" aria-hidden>
        {[1, 2].map((n) => (
          <li
            key={n}
            className={cn("h-1.5 w-10 rounded-full", n <= step ? "bg-primary" : "bg-muted")}
          />
        ))}
      </ol>
      <span className="font-mono text-xs text-ink-muted">
        Step {step} of 2: {step === 1 ? "subject and depth" : "about you"}
      </span>
    </div>
  );
}

function DepthCards({ name, defaultDepth }: { name: string; defaultDepth: ProgramDepth }) {
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {PROGRAM_DEPTHS.map((depth) => (
        <label key={depth} className={CARD}>
          <input
            type="radio"
            name={name}
            value={depth}
            defaultChecked={depth === defaultDepth}
            className="sr-only"
          />
          <span className="block text-sm font-bold">{PROGRAM_DEPTH_COPY[depth].label}</span>
          <span className="block font-mono text-xs text-teal-ink">{depthHours(depth)}</span>
          <span className="mt-1 block text-xs leading-snug text-muted-foreground">
            {PROGRAM_DEPTH_COPY[depth].blurb}
          </span>
        </label>
      ))}
    </div>
  );
}

/**
 * Step 1: subject and depth. A plain GET form to `?step=2`, so the choice lives in the URL and
 * survives back and refresh; nothing is saved until Draft.
 */
export function SubjectStep({
  subjects,
  subject,
  depth,
}: {
  subjects: string[];
  subject: string;
  depth: ProgramDepth;
}) {
  const id = useId();
  return (
    <form action="/programs/new" method="get" className="max-w-[44rem] space-y-6">
      <input type="hidden" name="step" value="2" />
      <div>
        <label htmlFor={`${id}-subject`} className={LABEL}>
          What do you want to learn?
        </label>
        <input
          id={`${id}-subject`}
          name="subject"
          required
          maxLength={SUBJECT_MAX_LENGTH}
          defaultValue={subject}
          list={subjects.length > 0 ? `${id}-subjects` : undefined}
          autoComplete="off"
          autoFocus={subject === ""}
          placeholder="TypeScript"
          className={cn(FIELD, "h-13 text-lg font-semibold")}
        />
        {subjects.length > 0 ? (
          <datalist id={`${id}-subjects`}>
            {subjects.map((s) => (
              <option key={s} value={displaySubject(s)} />
            ))}
          </datalist>
        ) : null}
        <p className="mt-1.5 text-xs text-ink-muted">
          A subject, not a course title. Sources in your library with this subject are used first.
        </p>
      </div>
      <fieldset>
        <legend className={LABEL}>How deep?</legend>
        <DepthCards name="depth" defaultDepth={depth} />
      </fieldset>
      <Button type="submit" size="lg">
        Next: about you
      </Button>
    </form>
  );
}

/**
 * Step 2: the optional intake, the research switch, and Draft my program. Every question can be
 * left empty; Skip drafts with none of them.
 */
export function IntakeStep({
  subject,
  depth,
  defaultHoursPerWeek,
}: {
  subject: string;
  depth: ProgramDepth;
  defaultHoursPerWeek: number;
}) {
  const id = useId();
  const [state, action, pending] = useActionState(createDraftAction, IDLE);
  const [purpose, setPurpose] = useState<IntakePurpose | null>(null);
  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const name = displaySubject(subject);
  /** Skip: draft from the subject and depth alone, keeping only the research choice. */
  function skip(event: React.MouseEvent<HTMLButtonElement>) {
    const form = event.currentTarget.form;
    const formData = new FormData();
    formData.set("subject", subject);
    formData.set("depth", depth);
    if (form?.querySelector<HTMLInputElement>('input[name="research"]')?.checked) {
      formData.set("research", "on");
    }
    startTransition(() => action(formData));
  }
  const backHref = `/programs/new?${new URLSearchParams({ subject, depth }).toString()}`;

  return (
    <form onSubmit={submitKeepingValues(action)} className="max-w-[44rem] space-y-7">
      <input type="hidden" name="subject" value={subject} />
      <input type="hidden" name="depth" value={depth} />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-muted/60 px-4 py-3 text-sm">
        <span className="font-bold">{name}</span>
        <span className="font-mono text-xs text-ink-muted">
          {PROGRAM_DEPTH_COPY[depth].label}, {depthHours(depth)}
        </span>
        <Link
          href={backHref}
          className="ml-auto inline-flex min-h-11 items-center gap-1 font-semibold text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4" />
          Change
        </Link>
      </div>

      <div>
        <label htmlFor={`${id}-knows`} className={LABEL}>
          What do you already know about {name}?{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <textarea
          id={`${id}-knows`}
          name="knows"
          rows={3}
          maxLength={INTAKE_KNOWS_MAX_LENGTH}
          placeholder="I write plain JavaScript every day but have never used types."
          aria-describedby={errors.knows ? `${id}-knows-error` : undefined}
          className={TEXTAREA}
        />
        <FieldError id={`${id}-knows-error`} message={errors.knows} />
        <p className="mt-1.5 text-xs text-ink-muted">
          The draft skips or shrinks what you already know.
        </p>
      </div>

      <fieldset>
        <legend className={LABEL}>
          Why are you learning it?{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </legend>
        <div className="flex flex-wrap gap-2">
          {INTAKE_PURPOSES.map((p) => (
            <label key={p} className={PILL}>
              <input
                type="radio"
                name="purpose"
                value={p}
                checked={purpose === p}
                onChange={() => setPurpose(p)}
                className="sr-only"
              />
              {PURPOSE_LABEL[p]}
            </label>
          ))}
          {purpose ? (
            <button
              type="button"
              onClick={() => setPurpose(null)}
              className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-muted-foreground underline-offset-4 hover:underline"
            >
              Clear
            </button>
          ) : null}
        </div>
        <label htmlFor={`${id}-note`} className="sr-only">
          A note about why
        </label>
        <input
          id={`${id}-note`}
          name="purposeNote"
          maxLength={INTAKE_PURPOSE_NOTE_MAX_LENGTH}
          autoComplete="off"
          placeholder="A note, for example: building a CLI for work"
          className={cn(FIELD, "mt-3")}
        />
        <FieldError id={`${id}-purpose-error`} message={errors.purpose ?? errors.purposeNote} />
      </fieldset>

      <div className="max-w-[14rem]">
        <label htmlFor={`${id}-hours`} className={LABEL}>
          Hours per week
        </label>
        <input
          id={`${id}-hours`}
          name="hoursPerWeek"
          type="number"
          inputMode="numeric"
          min={1}
          max={INTAKE_HOURS_PER_WEEK_MAX}
          defaultValue={defaultHoursPerWeek}
          aria-describedby={errors.hoursPerWeek ? `${id}-hours-error` : `${id}-hours-hint`}
          className={cn(FIELD, "tabular-nums")}
        />
        <FieldError id={`${id}-hours-error`} message={errors.hoursPerWeek} />
        <p id={`${id}-hours-hint`} className="mt-1.5 text-xs text-ink-muted">
          Gives the plan a finish estimate.
        </p>
      </div>

      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-4 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring">
        <input
          type="checkbox"
          name="research"
          defaultChecked
          className="mt-0.5 size-5 shrink-0 accent-primary"
        />
        <span>
          <span className="flex items-center gap-1.5 text-sm font-bold">
            <Globe aria-hidden className="size-4 text-primary" />
            Research current curricula first
          </span>
          <span className="mt-0.5 block text-sm text-muted-foreground">
            Slower, uses web search. Checks official docs and standard curricula, and proposes
            sources for your review. Nothing is added to a topic until you approve it.
          </span>
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
        <Button type="submit" size="lg" disabled={pending}>
          <Sparkles aria-hidden />
          {pending ? "Starting the draft..." : "Draft my program"}
        </Button>
        <Button type="button" variant="ghost" size="lg" disabled={pending} onClick={skip}>
          Skip the questions
        </Button>
        <span className="text-sm text-muted-foreground">
          Takes a few minutes. You review and edit everything before it becomes a program.
        </span>
        {state.status === "idle" ? null : <FormMessage state={state} className="basis-full" />}
      </div>
    </form>
  );
}
