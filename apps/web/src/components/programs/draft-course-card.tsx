"use client";

import { ArrowDown, ArrowUp, Plus, Sparkles, Trash2, X } from "lucide-react";
import type { DraftCourse } from "contracts/types";
import { DraftSources } from "@/components/programs/draft-sources";
import { buildsOnLabel } from "@/components/programs/draft-edit";
import { Button } from "@/components/ui/button";
import { startsWithObjectiveVerb } from "@/lib/objective-verbs";
import type { DraftRedraft } from "@/lib/program-draft";
import { cn } from "@/lib/utils";
import type { DraftSourceView } from "@/server/services/program-drafts";

export const OBJECTIVES_MIN = 2;
export const OBJECTIVES_MAX = 4;
export const COURSE_HOURS_MIN = 1;
export const COURSE_HOURS_MAX = 40;

/** Text that reads as text until hovered or focused, then shows it is a field. */
const INLINE =
  "w-full rounded-lg border border-transparent bg-transparent px-2 py-1.5 outline-none transition-colors placeholder:text-ink-muted hover:border-border focus-visible:border-ring focus-visible:bg-card focus-visible:ring-3 focus-visible:ring-ring/30 disabled:hover:border-transparent";

const ICON_BUTTON =
  "inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-35 sm:size-9";

export type CourseCardProps = {
  course: DraftCourse;
  index: number;
  count: number;
  /** True when a later course comes after this capstone (shown as a warning). */
  capstoneNotLast: boolean;
  redraft: DraftRedraft | undefined;
  /** Edits are off while any redraft runs, so its result cannot overwrite them. */
  locked: boolean;
  /** Why Redraft is off (unsaved edits), or null. */
  redraftBlocked: string | null;
  byId: ReadonlyMap<string, DraftSourceView>;
  byUrl: ReadonlyMap<string, DraftSourceView>;
  available: DraftSourceView[];
  onChange: (patch: Partial<DraftCourse>) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
  onRedraft: () => void;
};

export function DraftCourseCard({
  course,
  index,
  count,
  capstoneNotLast,
  redraft,
  locked,
  redraftBlocked,
  byId,
  byUrl,
  available,
  onChange,
  onMove,
  onRemove,
  onRedraft,
}: CourseCardProps) {
  const number = index + 1;
  const id = `draft-course-${number}`;
  const running = redraft?.status === "running";
  const capstone = course.kind === "capstone";
  const builds = buildsOnLabel(course.prerequisites);
  const earlier = Array.from({ length: index }, (_, i) => i + 1);

  function setObjective(i: number, value: string) {
    onChange({ objectives: course.objectives.map((o, j) => (j === i ? value : o)) });
  }

  function togglePrerequisite(n: number) {
    const has = course.prerequisites.includes(n);
    const next = has ? course.prerequisites.filter((p) => p !== n) : [...course.prerequisites, n];
    onChange({ prerequisites: next.sort((a, b) => a - b) });
  }

  return (
    <li className="relative flex gap-3 sm:gap-4" aria-labelledby={`${id}-label`}>
      <div className="flex flex-col items-center">
        <span
          aria-hidden
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-full border-2 text-base font-extrabold tabular-nums",
            capstone
              ? "border-primary bg-primary text-primary-foreground"
              : "border-primary/40 bg-card text-teal-ink",
          )}
        >
          {number}
        </span>
        {index < count - 1 ? <span aria-hidden className="mt-1 w-0.5 flex-1 bg-border" /> : null}
      </div>

      <article
        className={cn(
          "mb-4 min-w-0 flex-1 rounded-xl border border-border bg-card p-3 sm:p-5",
          capstone && "border-primary/50 shadow-[inset_4px_0_0_var(--primary)]",
          running && "opacity-60",
        )}
        aria-busy={running || undefined}
      >
        <p id={`${id}-label`} className="sr-only">
          Course {number}
          {capstone ? ", capstone" : ""}: {course.title || "untitled"}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {capstone ? (
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-bold text-primary-foreground">
              Capstone
            </span>
          ) : null}
          {builds ? <span className="font-mono text-xs text-ink-muted">{builds}</span> : null}
          <div className="ml-auto flex items-center">
            <button
              type="button"
              className={ICON_BUTTON}
              disabled={locked || index === 0}
              onClick={() => onMove(index - 1)}
              aria-label={`Move course ${number} up`}
            >
              <ArrowUp aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              className={ICON_BUTTON}
              disabled={locked || index === count - 1}
              onClick={() => onMove(index + 1)}
              aria-label={`Move course ${number} down`}
            >
              <ArrowDown aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              className={cn(ICON_BUTTON, "hover:bg-destructive/10 hover:text-destructive")}
              disabled={locked || count === 1}
              onClick={onRemove}
              aria-label={`Remove course ${number}`}
            >
              <Trash2 aria-hidden className="size-4" />
            </button>
          </div>
        </div>

        {running ? (
          <p
            role="status"
            className="mt-2 flex items-center gap-2 rounded-lg bg-teal-soft px-3 py-2 text-sm font-semibold text-teal-ink"
          >
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-primary" />
            Redrafting this course. This page updates itself.
          </p>
        ) : null}
        {redraft?.status === "failed" ? (
          <p
            role="alert"
            className="mt-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            The redraft did not finish{redraft.error ? `: ${redraft.error}` : "."} The course is
            unchanged.
          </p>
        ) : null}

        <label htmlFor={`${id}-title`} className="sr-only">
          Course {number} title
        </label>
        <input
          id={`${id}-title`}
          value={course.title}
          disabled={locked}
          onChange={(e) => onChange({ title: e.currentTarget.value })}
          placeholder="Course title"
          className={cn(INLINE, "-mx-2 mt-1 text-lg font-extrabold tracking-[-0.02em]")}
          style={{ width: "calc(100% + 1rem)" }}
        />
        <label htmlFor={`${id}-goal`} className="sr-only">
          Course {number} goal
        </label>
        <textarea
          id={`${id}-goal`}
          value={course.goal}
          disabled={locked}
          rows={2}
          onChange={(e) => onChange({ goal: e.currentTarget.value })}
          placeholder="What the learner can do after this course"
          className={cn(
            INLINE,
            "-mx-2 resize-none text-[0.9375rem] text-muted-foreground [field-sizing:content]",
          )}
          style={{ width: "calc(100% + 1rem)" }}
        />

        <fieldset className="mt-3">
          <legend className="mb-1 text-[0.8125rem] font-bold">Objectives</legend>
          <ul className="space-y-1">
            {course.objectives.map((objective, i) => {
              const weak = objective.trim() !== "" && !startsWithObjectiveVerb(objective);
              const objectiveId = `${id}-objective-${i}`;
              return (
                <li key={i}>
                  <div className="flex items-start gap-1">
                    <span aria-hidden className="mt-3 size-1.5 shrink-0 rounded-full bg-primary" />
                    <label htmlFor={objectiveId} className="sr-only">
                      Objective {i + 1}
                    </label>
                    <input
                      id={objectiveId}
                      value={objective}
                      disabled={locked}
                      onChange={(e) => setObjective(i, e.currentTarget.value)}
                      placeholder="Explain, Build, Debug..."
                      aria-describedby={weak ? `${objectiveId}-hint` : undefined}
                      className={cn(INLINE, "text-sm")}
                    />
                    <button
                      type="button"
                      className={ICON_BUTTON}
                      disabled={locked || course.objectives.length <= OBJECTIVES_MIN}
                      onClick={() =>
                        onChange({ objectives: course.objectives.filter((_, j) => j !== i) })
                      }
                      aria-label={`Remove objective ${i + 1}`}
                    >
                      <X aria-hidden className="size-4" />
                    </button>
                  </div>
                  {weak ? (
                    <p id={`${objectiveId}-hint`} className="ml-4 px-2 text-xs text-status-action">
                      Start with an action verb, such as Explain, Build or Debug.
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {course.objectives.length < OBJECTIVES_MAX ? (
            <button
              type="button"
              disabled={locked}
              onClick={() => onChange({ objectives: [...course.objectives, ""] })}
              className="ml-2 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary underline-offset-4 hover:underline disabled:opacity-50 sm:min-h-9"
            >
              <Plus aria-hidden className="size-4" />
              Add an objective
            </button>
          ) : null}
        </fieldset>

        <div className="mt-3 grid gap-4 sm:grid-cols-[8rem_1fr]">
          <div>
            <label htmlFor={`${id}-hours`} className="mb-1 block text-[0.8125rem] font-bold">
              Hours
            </label>
            <input
              id={`${id}-hours`}
              type="number"
              inputMode="numeric"
              min={COURSE_HOURS_MIN}
              max={COURSE_HOURS_MAX}
              value={Number.isFinite(course.hours) ? course.hours : ""}
              disabled={locked}
              onChange={(e) => onChange({ hours: e.currentTarget.valueAsNumber })}
              className="h-11 w-24 rounded-lg border border-input bg-card px-3 text-base tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
            />
          </div>
          {earlier.length > 0 ? (
            <fieldset>
              <legend className="mb-1 text-[0.8125rem] font-bold">Builds on</legend>
              <div className="flex flex-wrap gap-1.5">
                {earlier.map((n) => (
                  <label
                    key={n}
                    className="inline-flex size-11 cursor-pointer items-center justify-center rounded-lg border border-border font-mono text-sm font-semibold transition-colors hover:border-primary/40 has-checked:border-primary has-checked:bg-teal-soft has-checked:text-teal-ink has-disabled:cursor-default has-focus-visible:outline-2 has-focus-visible:outline-ring sm:size-9"
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={course.prerequisites.includes(n)}
                      disabled={locked}
                      onChange={() => togglePrerequisite(n)}
                      aria-label={`Builds on course ${n}`}
                    />
                    {n}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
        </div>

        <div className="mt-3">
          <label htmlFor={`${id}-why`} className="mb-0.5 block text-[0.8125rem] font-bold">
            Why here
          </label>
          <textarea
            id={`${id}-why`}
            value={course.why_here}
            disabled={locked}
            rows={2}
            onChange={(e) => onChange({ why_here: e.currentTarget.value })}
            placeholder="Why this course comes at this point"
            className={cn(
              INLINE,
              "-mx-2 resize-none text-sm text-muted-foreground [field-sizing:content]",
            )}
            style={{ width: "calc(100% + 1rem)" }}
          />
        </div>

        <label className="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold">
          <input
            type="checkbox"
            checked={capstone}
            disabled={locked}
            onChange={(e) => onChange({ kind: e.currentTarget.checked ? "capstone" : "core" })}
            className="size-5 accent-primary"
          />
          Capstone project
        </label>
        {capstone && capstoneNotLast ? (
          <p className="text-xs text-status-action">A capstone works best as the last course.</p>
        ) : null}

        <div className="mt-4 border-t border-border pt-4">
          <DraftSources
            courseNumber={number}
            libraryIds={course.library_source_ids}
            researchUrls={course.research_source_urls}
            byId={byId}
            byUrl={byUrl}
            available={available}
            disabled={locked}
            onLibraryChange={(ids) => onChange({ library_source_ids: ids })}
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={locked || redraftBlocked !== null}
            onClick={onRedraft}
            className="min-h-11 sm:min-h-9"
          >
            <Sparkles aria-hidden />
            {redraft?.status === "failed" ? "Try the redraft again" : "Redraft this course"}
          </Button>
          {redraftBlocked && !locked ? (
            <span className="text-xs text-ink-muted">{redraftBlocked}</span>
          ) : null}
        </div>
      </article>
    </li>
  );
}
