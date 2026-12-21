"use client";

import { useState, useTransition } from "react";
import { ExternalLink, Plus, X } from "lucide-react";
import type { ProgramDraft } from "contracts/types";
import { DraftCourseCard } from "@/components/programs/draft-course-card";
import {
  addCourse,
  cleanDraft,
  moveCourse,
  removeCourse,
  totalHours,
  updateCourse,
} from "@/components/programs/draft-edit";
import { DraftRedraftDialog } from "@/components/programs/draft-redraft-dialog";
import { Button } from "@/components/ui/button";
import { IDLE, type ActionState } from "@/lib/action-state";
import { weeksEstimate } from "@/lib/program-draft";
import { cn } from "@/lib/utils";
import {
  acceptDraftAction,
  discardDraftAction,
  saveDraftEditsAction,
} from "@/server/actions/program-drafts";
import type { DraftSourceView, DraftView } from "@/server/services/program-drafts";

const GOAL_CHECKS_MIN = 2;
const GOAL_CHECKS_MAX = 5;

const INLINE =
  "w-full rounded-lg border border-transparent bg-transparent px-2 py-1.5 outline-none transition-colors placeholder:text-ink-muted hover:border-border focus-visible:border-ring focus-visible:bg-card focus-visible:ring-3 focus-visible:ring-ring/30 disabled:hover:border-transparent";

/** The view a client review needs: dates arrive as ISO strings across the RSC boundary. */
export type DraftReviewView = Omit<DraftView, "createdAt" | "updatedAt" | "draft"> & {
  draft: ProgramDraft;
};

/** Rule notes the owner can see while editing, before any save. Never blocking. */
export function liveWarnings(draft: ProgramDraft, budget: DraftView["budget"]): string[] {
  const notes: string[] = [];
  const count = draft.courses.length;
  if (count < budget.minCourses || count > budget.maxCourses) {
    notes.push(
      `This depth usually has ${budget.minCourses} to ${budget.maxCourses} courses; the plan has ${count}.`,
    );
  }
  const hours = totalHours(draft);
  if (hours < budget.minHours || hours > budget.maxHours) {
    notes.push(
      `About ${hours} h in all; this depth aims for about ${budget.targetHours} h (${budget.minHours} to ${budget.maxHours} h).`,
    );
  }
  const capstones = draft.courses.filter((c) => c.kind === "capstone").length;
  if (capstones === 0) notes.push("No capstone: a closing project ties the courses together.");
  if (capstones > 1) notes.push(`There are ${capstones} capstones; one closing project is usual.`);
  return notes;
}

let nextKey = 0;
const freshKeys = (n: number) => Array.from({ length: n }, () => `course-${nextKey++}`);

function HoursBand({ hours, budget }: { hours: number; budget: DraftView["budget"] }) {
  // The scale runs to a bit past the band's top so an over-budget plan still shows its marker.
  const scale = Math.max(budget.maxHours * 1.25, hours * 1.05, 1);
  const pct = (n: number) => `${Math.min(100, (n / scale) * 100)}%`;
  const within = hours >= budget.minHours && hours <= budget.maxHours;
  return (
    <div>
      <div className="relative h-2.5 rounded-full bg-muted" aria-hidden>
        <span
          className="absolute inset-y-0 rounded-full bg-teal-soft ring-1 ring-primary/30"
          style={{
            left: pct(budget.minHours),
            width: `calc(${pct(budget.maxHours)} - ${pct(budget.minHours)})`,
          }}
        />
        <span
          className={cn(
            "absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card shadow",
            within ? "bg-primary" : "bg-status-action",
          )}
          style={{ left: pct(hours) }}
        />
      </div>
      <p className="mt-1.5 font-mono text-xs text-ink-muted">
        Aim: about {budget.targetHours} h ({budget.minHours} to {budget.maxHours} h)
      </p>
    </div>
  );
}

/**
 * The ready draft, editable in place: goal, order, courses and sources. Save edits stores the
 * draft (only `errors` refuse it), Create program saves first if needed and then accepts it.
 * While a redraft runs the page is read-only, because the redraft's result replaces the saved
 * draft and would overwrite unsaved edits.
 */
export function DraftReview({ view }: { view: DraftReviewView }) {
  const serverJson = JSON.stringify(view.draft);
  const [seen, setSeen] = useState(serverJson);
  const [draft, setDraft] = useState<ProgramDraft>(view.draft);
  const [keys, setKeys] = useState(() => freshKeys(view.draft.courses.length));
  const [result, setResult] = useState<ActionState>(IDLE);
  const [busy, startBusy] = useTransition();
  const [busyLabel, setBusyLabel] = useState<"save" | "create" | "discard" | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [redraftIndex, setRedraftIndex] = useState<number | null>(null);

  // A new saved draft from the server (a save, or a redraft that finished) replaces local state.
  if (seen !== serverJson) {
    setSeen(serverJson);
    setDraft(view.draft);
    setKeys(freshKeys(view.draft.courses.length));
  }

  const dirty = JSON.stringify(draft) !== serverJson;
  const locked = view.redrafts.some((r) => r.status === "running");
  const hours = totalHours(draft);
  const weeks = weeksEstimate(hours, view.intake.hoursPerWeek);
  const notes = liveWarnings(draft, view.budget);
  const blocking = dirty ? [] : view.errors;
  const lastCapstone = draft.courses.findLastIndex((c) => c.kind === "capstone");

  const byId = new Map<string, DraftSourceView>();
  const byUrl = new Map<string, DraftSourceView>();
  for (const s of [...view.availableLibrary, ...view.courseSources.flatMap((c) => c.library)]) {
    byId.set(s.id, s);
  }
  for (const s of view.courseSources.flatMap((c) => c.research)) byUrl.set(s.url, s);

  function edit(next: ProgramDraft) {
    setDraft(next);
    setResult(IDLE);
  }

  function move(from: number, to: number) {
    edit(moveCourse(draft, from, to));
    setKeys((k) => {
      const next = [...k];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  }

  function remove(index: number) {
    edit(removeCourse(draft, index));
    setKeys((k) => k.filter((_, i) => i !== index));
  }

  function add() {
    const added = addCourse(draft);
    edit(added.draft);
    setKeys((k) => {
      const next = [...k];
      next.splice(added.index, 0, ...freshKeys(1));
      return next;
    });
    requestAnimationFrame(() =>
      document.getElementById(`draft-course-${added.index + 1}-title`)?.focus(),
    );
  }

  function draftForm(): FormData {
    const form = new FormData();
    form.set("draftId", view.id);
    form.set("draft", JSON.stringify(cleanDraft(draft)));
    return form;
  }

  function save() {
    setBusyLabel("save");
    startBusy(async () => {
      setResult(await saveDraftEditsAction(IDLE, draftForm()));
    });
  }

  function create() {
    setBusyLabel("create");
    startBusy(async () => {
      if (dirty) {
        const saved = await saveDraftEditsAction(IDLE, draftForm());
        if (saved.status === "error") return setResult(saved);
      }
      const idForm = new FormData();
      idForm.set("draftId", view.id);
      // Redirects to the new program on success.
      setResult(await acceptDraftAction(IDLE, idForm));
    });
  }

  function discard() {
    setBusyLabel("discard");
    startBusy(async () => {
      const idForm = new FormData();
      idForm.set("draftId", view.id);
      setResult(await discardDraftAction(IDLE, idForm));
    });
  }

  const savedNotes =
    result.status === "success" && result.message
      ? result.message.split("\n").filter((line) => line.trim() !== "")
      : [];
  const redraftFor = (i: number) => view.redrafts.find((r) => r.index === i);

  return (
    <div className="pb-28">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-12">
        <div className="min-w-0 space-y-8">
          {locked ? (
            <p
              role="status"
              className="flex items-center gap-2 rounded-xl bg-teal-soft px-4 py-3 text-sm font-semibold text-teal-ink"
            >
              <span aria-hidden className="size-2 animate-pulse rounded-full bg-primary" />A course
              is being redrafted. Editing is paused until it is done; this page updates itself.
            </p>
          ) : null}

          <section aria-labelledby="draft-goal-heading" className="space-y-4">
            <label htmlFor="draft-title" className="sr-only">
              Program title
            </label>
            <textarea
              id="draft-title"
              value={draft.title}
              rows={1}
              disabled={locked}
              onChange={(e) =>
                edit({ ...draft, title: e.currentTarget.value.replace(/\s*\n\s*/g, " ") })
              }
              className={cn(
                INLINE,
                "-mx-2 resize-none text-[2rem] leading-[1.1] font-extrabold tracking-[-0.035em] sm:text-[2.75rem] [field-sizing:content]",
              )}
              style={{ width: "calc(100% + 1rem)" }}
            />
            <div className="rounded-2xl border-[1.5px] border-primary/40 bg-teal-soft/50 p-4 sm:p-6">
              <h2 id="draft-goal-heading" className="text-[0.8125rem] font-bold text-teal-ink">
                The goal
              </h2>
              <label htmlFor="draft-goal" className="sr-only">
                Goal statement
              </label>
              <textarea
                id="draft-goal"
                value={draft.goal.statement}
                disabled={locked}
                rows={2}
                onChange={(e) =>
                  edit({ ...draft, goal: { ...draft.goal, statement: e.currentTarget.value } })
                }
                className={cn(
                  INLINE,
                  "-mx-2 mt-1 resize-none text-lg leading-snug font-semibold [field-sizing:content]",
                )}
                style={{ width: "calc(100% + 1rem)" }}
              />
              <fieldset className="mt-3">
                <legend className="mb-1 text-[0.8125rem] font-bold">Done when you can</legend>
                <ul className="space-y-1">
                  {draft.goal.done_when.map((check, i) => (
                    <li key={i} className="flex items-start gap-1">
                      <span
                        aria-hidden
                        className="mt-2.5 size-4 shrink-0 rounded border-[1.5px] border-primary"
                      />
                      <label htmlFor={`draft-check-${i}`} className="sr-only">
                        Check {i + 1}
                      </label>
                      <input
                        id={`draft-check-${i}`}
                        value={check}
                        disabled={locked}
                        onChange={(e) => {
                          const value = e.currentTarget.value;
                          edit({
                            ...draft,
                            goal: {
                              ...draft.goal,
                              done_when: draft.goal.done_when.map((c, j) => (j === i ? value : c)),
                            },
                          });
                        }}
                        className={cn(INLINE, "text-[0.9375rem]")}
                      />
                      <button
                        type="button"
                        disabled={locked || draft.goal.done_when.length <= GOAL_CHECKS_MIN}
                        onClick={() =>
                          edit({
                            ...draft,
                            goal: {
                              ...draft.goal,
                              done_when: draft.goal.done_when.filter((_, j) => j !== i),
                            },
                          })
                        }
                        aria-label={`Remove check ${i + 1}`}
                        className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-35 sm:size-9"
                      >
                        <X aria-hidden className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
                {draft.goal.done_when.length < GOAL_CHECKS_MAX ? (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() =>
                      edit({
                        ...draft,
                        goal: { ...draft.goal, done_when: [...draft.goal.done_when, ""] },
                      })
                    }
                    className="ml-4 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary underline-offset-4 hover:underline disabled:opacity-50 sm:min-h-9"
                  >
                    <Plus aria-hidden className="size-4" />
                    Add a check
                  </button>
                ) : null}
              </fieldset>
            </div>
          </section>

          <section aria-labelledby="draft-courses-heading">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="draft-courses-heading" className="text-xl font-extrabold tracking-[-0.02em]">
                Courses
              </h2>
              <p className="font-mono text-sm text-ink-muted">
                {draft.courses.length} {draft.courses.length === 1 ? "course" : "courses"}, about{" "}
                {hours} h
              </p>
            </div>
            <ol>
              {draft.courses.map((course, i) => (
                <DraftCourseCard
                  key={keys[i]}
                  course={course}
                  index={i}
                  count={draft.courses.length}
                  capstoneNotLast={course.kind === "capstone" && i < draft.courses.length - 1}
                  redraft={redraftFor(i)}
                  locked={locked}
                  redraftBlocked={dirty ? "Save your edits first, then redraft." : null}
                  byId={byId}
                  byUrl={byUrl}
                  available={view.availableLibrary}
                  onChange={(patch) => edit(updateCourse(draft, i, patch))}
                  onMove={(to) => move(i, to)}
                  onRemove={() => remove(i)}
                  onRedraft={() => setRedraftIndex(i)}
                />
              ))}
            </ol>
            <button
              type="button"
              disabled={locked}
              onClick={add}
              className="ml-14 inline-flex min-h-11 items-center gap-1.5 rounded-lg border-[1.5px] border-dashed border-primary/50 px-4 text-sm font-semibold text-primary hover:bg-teal-soft disabled:opacity-50"
            >
              <Plus aria-hidden className="size-4" />
              Add a course{lastCapstone === draft.courses.length - 1 ? " before the capstone" : ""}
            </button>
          </section>
        </div>

        <aside className="space-y-6 lg:sticky lg:top-6 lg:self-start">
          <section
            aria-labelledby="draft-plan-heading"
            className="rounded-xl border border-border bg-card p-4 sm:p-5"
          >
            <h2 id="draft-plan-heading" className="text-sm font-bold">
              The plan
            </h2>
            <p className="mt-1 text-[1.0625rem] font-semibold">
              {draft.courses.length} courses, about {hours} h
              {weeks ? `, about ${weeks} ${weeks === 1 ? "week" : "weeks"} at your pace` : ""}
            </p>
            <div className="mt-3">
              <HoursBand hours={hours} budget={view.budget} />
            </div>
            {notes.length > 0 ? (
              <ul className="mt-4 space-y-1.5 border-t border-border pt-3 text-sm">
                {notes.map((note) => (
                  <li key={note} className="flex gap-2">
                    <span
                      aria-hidden
                      className="mt-1.5 size-1.5 shrink-0 rounded-full bg-status-action"
                    />
                    {note}
                  </li>
                ))}
              </ul>
            ) : null}
            {view.warnings.length > 0 && !dirty ? (
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-semibold text-muted-foreground">
                  All plan notes ({view.warnings.length})
                </summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                  {view.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </section>

          <section aria-labelledby="draft-why-heading" className="space-y-2">
            <h2 id="draft-why-heading" className="text-sm font-bold">
              Why this order
            </h2>
            <label htmlFor="draft-rationale" className="sr-only">
              Why this order
            </label>
            <textarea
              id="draft-rationale"
              value={draft.rationale}
              disabled={locked}
              rows={4}
              onChange={(e) => edit({ ...draft, rationale: e.currentTarget.value })}
              className={cn(
                INLINE,
                "-mx-2 resize-none text-sm leading-relaxed text-muted-foreground [field-sizing:content]",
              )}
              style={{ width: "calc(100% + 1rem)" }}
            />
          </section>

          {view.references.length > 0 ? (
            <section aria-labelledby="draft-refs-heading" className="space-y-2">
              <h2 id="draft-refs-heading" className="text-sm font-bold">
                Curricula it checked
              </h2>
              <ul className="space-y-2.5">
                {view.references.map((ref) => (
                  <li key={ref.url} className="text-sm">
                    <a
                      href={ref.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-start gap-1 font-semibold text-primary underline-offset-4 hover:underline"
                    >
                      {ref.title}
                      <ExternalLink aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                    <span className="block text-xs text-muted-foreground">{ref.why}</span>
                  </li>
                ))}
              </ul>
              {view.researchSummary ? (
                <details className="text-sm">
                  <summary className="cursor-pointer font-semibold text-muted-foreground">
                    What the research found
                  </summary>
                  <p className="mt-2 leading-relaxed text-muted-foreground">
                    {view.researchSummary}
                  </p>
                </details>
              ) : null}
            </section>
          ) : null}
        </aside>
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 mt-8 border-t border-border bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        {blocking.length > 0 ? (
          <div role="alert" className="mb-2 text-sm text-destructive">
            <p className="font-semibold">Fix these before creating the program:</p>
            <ul className="list-disc pl-5">
              {blocking.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {result.status === "error" ? (
          <p role="alert" className="mb-2 text-sm whitespace-pre-line text-destructive">
            {result.message}
          </p>
        ) : null}
        {result.status === "success" ? (
          <div role="status" className="mb-2 text-sm">
            <p className="font-semibold text-teal-ink">Edits saved.</p>
            {savedNotes.length > 0 ? (
              <ul className="list-disc pl-5 text-muted-foreground">
                {savedNotes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <Button
            type="button"
            size="lg"
            onClick={create}
            disabled={busy || locked || blocking.length > 0}
          >
            {busy && busyLabel === "create"
              ? "Creating..."
              : dirty
                ? "Save and create program"
                : "Create program"}
          </Button>
          <Button
            type="button"
            size="lg"
            variant="outline"
            onClick={save}
            disabled={busy || locked || !dirty}
          >
            {busy && busyLabel === "save" ? "Saving..." : dirty ? "Save edits" : "Saved"}
          </Button>
          <span className="ml-auto flex items-center gap-2">
            {confirmDiscard ? (
              <>
                <span className="text-sm text-muted-foreground">Discard this draft?</span>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={discard}
                  disabled={busy}
                  className="min-h-11"
                >
                  {busy && busyLabel === "discard" ? "Discarding..." : "Yes, discard"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setConfirmDiscard(false)}
                  className="min-h-11"
                >
                  Keep it
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setConfirmDiscard(true)}
                disabled={busy}
                className="min-h-11"
              >
                Discard
              </Button>
            )}
          </span>
        </div>
      </div>

      <DraftRedraftDialog
        key={redraftIndex ?? "closed"}
        draftId={view.id}
        index={redraftIndex}
        title={redraftIndex === null ? "" : (draft.courses[redraftIndex]?.title ?? "")}
        lastInstruction={redraftIndex === null ? undefined : redraftFor(redraftIndex)?.instruction}
        onClose={() => setRedraftIndex(null)}
      />
    </div>
  );
}
