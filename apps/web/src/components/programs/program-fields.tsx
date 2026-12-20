"use client";

import { useState } from "react";
import { FieldError } from "@/components/form-message";
import { PROGRAM_DEPTHS, type ProgramDepth } from "@/lib/course-state";
import {
  GOAL_MAX_LENGTH,
  PROGRAM_DEPTH_COPY,
  TITLE_MAX_LENGTH,
  depthHours,
} from "@/lib/program-view";
import { displaySubject } from "@/lib/subjects";
import { cn } from "@/lib/utils";

export const FIELD =
  "h-11 w-full rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive";
export const TEXTAREA =
  "w-full rounded-lg border border-input bg-card px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive";
export const LABEL = "mb-1.5 block text-sm font-semibold";

type Errors = Partial<Record<string, string>>;

/** aria props tying a field to its error message, when there is one. */
export const invalid = (id: string, message?: string) =>
  message ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` } : {};

/**
 * Title, subject, depth and goal: the program's own fields, shared by the new program form and
 * the settings card. In `follow` mode the title copies the subject as typed until the learner
 * edits the title, so "JavaScript" in the subject gives a "JavaScript" program.
 */
export function ProgramFields({
  id,
  subjects,
  errors,
  defaults,
  follow = false,
  compact = false,
}: {
  id: string;
  /** Library subjects offered as suggestions. */
  subjects: string[];
  errors: Errors;
  defaults?: { title: string; subject: string; depth: ProgramDepth; goal: string | null };
  follow?: boolean;
  /** Stacks the depth cards (narrow side column). */
  compact?: boolean;
}) {
  const [subject, setSubject] = useState(defaults ? displaySubject(defaults.subject) : "");
  const [title, setTitle] = useState(defaults?.title ?? "");
  const [titleEdited, setTitleEdited] = useState(!follow);
  const shownTitle = titleEdited ? title : subject.trim();
  const listId = `${id}-subjects`;

  return (
    <>
      <div>
        <label htmlFor={`${id}-subject`} className={LABEL}>
          Subject
        </label>
        <input
          id={`${id}-subject`}
          name="subject"
          required
          maxLength={40}
          list={subjects.length > 0 ? listId : undefined}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          autoComplete="off"
          placeholder="javascript"
          {...invalid(`${id}-subject`, errors.subject)}
          className={FIELD}
        />
        {subjects.length > 0 ? (
          <datalist id={listId}>
            {subjects.map((s) => (
              <option key={s} value={displaySubject(s)} />
            ))}
          </datalist>
        ) : null}
        <FieldError id={`${id}-subject-error`} message={errors.subject} />
        <p className="mt-1.5 text-xs text-ink-muted">
          Sources in your library with this subject are offered first.
        </p>
      </div>

      <div>
        <label htmlFor={`${id}-title`} className={LABEL}>
          Title
        </label>
        <input
          id={`${id}-title`}
          name="title"
          required
          maxLength={TITLE_MAX_LENGTH}
          value={shownTitle}
          onChange={(e) => {
            setTitleEdited(true);
            setTitle(e.target.value);
          }}
          autoComplete="off"
          placeholder="JavaScript"
          {...invalid(`${id}-title`, errors.title)}
          className={cn(FIELD, "font-semibold")}
        />
        <FieldError id={`${id}-title-error`} message={errors.title} />
      </div>

      <fieldset>
        <legend className={LABEL}>Depth</legend>
        <div className={cn("grid gap-2", !compact && "sm:grid-cols-3")}>
          {PROGRAM_DEPTHS.map((depth) => (
            <label
              key={depth}
              className="cursor-pointer rounded-lg border-[1.5px] border-border bg-card p-3 transition-colors hover:border-primary/40 has-checked:border-primary has-checked:bg-teal-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
            >
              <input
                type="radio"
                name="depth"
                value={depth}
                defaultChecked={depth === (defaults?.depth ?? "working")}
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
        <FieldError id={`${id}-depth-error`} message={errors.depth} />
      </fieldset>

      <div>
        <label htmlFor={`${id}-goal`} className={LABEL}>
          Goal <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <textarea
          id={`${id}-goal`}
          name="goal"
          rows={2}
          maxLength={GOAL_MAX_LENGTH}
          defaultValue={defaults?.goal ?? ""}
          placeholder="What should you be able to do when you finish?"
          {...invalid(`${id}-goal`, errors.goal)}
          className={TEXTAREA}
        />
        <FieldError id={`${id}-goal-error`} message={errors.goal} />
      </div>
    </>
  );
}
