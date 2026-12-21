"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { KindTag, SubjectChips } from "@/components/library/subject-chips";
import { startCourseAction } from "@/server/actions/programs";
import type { CourseView } from "@/server/services/programs";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { displaySubject } from "@/lib/subjects";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import type { LibraryEntry } from "@/server/services/library";

function SourceOption({
  entry,
  checked,
  onToggle,
}: {
  entry: LibraryEntry;
  checked: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  return (
    <li>
      <label
        htmlFor={id}
        className="flex cursor-pointer gap-3 rounded-xl border border-border bg-card p-3.5 transition-colors hover:border-primary/40 has-checked:border-primary has-checked:bg-teal-soft/60 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
      >
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="mt-0.5 size-5 shrink-0 accent-primary"
        />
        <span className="min-w-0 flex-1 space-y-1.5">
          <span className="block leading-snug font-semibold">{entry.title}</span>
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
            <span className="truncate">{entry.domain}</span>
            <span aria-hidden>·</span>
            <KindTag kind={entry.kind} />
          </span>
          <SubjectChips subjects={entry.subjects} />
        </span>
      </label>
    </li>
  );
}

/**
 * "Start this course": pick approved library sources, the program's subject first. The course
 * becomes a topic with those sources and the action redirects to it. A native modal dialog: focus
 * moves in on open, Escape closes it, and the caller returns focus.
 */
export function StartCourseDialog({
  course,
  subject,
  entries,
  optional = false,
  onClose,
}: {
  /** The ready course to start, or null when the dialog is closed. */
  course: (Pick<CourseView, "id" | "position" | "title"> & { plannedSourceIds?: string[] }) | null;
  subject: string;
  /** Approved library entries. */
  entries: LibraryEntry[];
  /**
   * Companion sections: the section's outline is added for you, so picks are optional extras
   * and the dialog can start with none.
   */
  optional?: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [state, action, pending] = useActionState(startCourseAction, IDLE);
  // A drafted course's planned sources: the approved ones are preselected and listed first; the
  // others (still proposed, or rejected) are counted with a pointer to Sources. Only approved
  // entries ever reach a topic.
  const planned = new Set(course?.plannedSourceIds ?? []);
  const plannedReady = entries.filter((e) => planned.has(e.id));
  const plannedWaiting = planned.size - plannedReady.length;
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(plannedReady.map((e) => e.id)));
  const [showAll, setShowAll] = useState(false);
  const open = course !== null;

  const unplanned = entries.filter((e) => !planned.has(e.id));
  const matching = unplanned.filter((e) => e.subjects.includes(subject));
  const others = unplanned.filter((e) => !e.subjects.includes(subject));
  const subjectName = displaySubject(subject);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog
        .querySelector<HTMLElement>('input[type="checkbox"], [data-autofocus], a[href]')
        ?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function toggle(id: string) {
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Only picks the learner can see count and submit: picks under "All subjects" are kept while it
  // is off (they come back if it is turned on again) but are not sent.
  const visible = new Set(
    [...plannedReady, ...matching, ...(showAll ? others : [])].map((e) => e.id),
  );
  const picked = [...chosen].filter((id) => visible.has(id));
  const count = picked.length;

  return (
    <dialog
      ref={ref}
      aria-labelledby={headingId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-auto max-h-[min(46rem,calc(100dvh-2rem))] w-[min(36rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-background p-0 text-foreground shadow-[0_24px_60px_-20px_rgb(23_32_30/0.45)] backdrop:bg-scrim backdrop:backdrop-blur-[2px]"
    >
      {course ? (
        <form onSubmit={submitKeepingValues(action)} className="flex max-h-[inherit] flex-col">
          <input type="hidden" name="courseId" value={course.id} />
          {picked.map((id) => (
            <input key={id} type="hidden" name="librarySourceIds" value={id} />
          ))}

          <div className="flex items-start justify-between gap-4 border-b border-border bg-card px-5 py-4 sm:px-6">
            <div className="min-w-0">
              <p className="text-[0.8125rem] font-bold text-primary">
                {optional ? "Section" : "Course"} {course.position}
              </p>
              <h2 id={headingId} className="text-lg font-extrabold tracking-[-0.02em] text-balance">
                Start {course.title}
              </h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {optional
                  ? "The section's public outline is added for you. Pick library sources to add alongside it, or start with the outline only."
                  : "Pick sources from your library. The course becomes a topic, and each source is read and cited like any link."}
              </p>
            </div>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={onClose}
              aria-label="Close"
            >
              <X aria-hidden />
            </Button>
          </div>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
            {plannedReady.length > 0 ? (
              <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-bold">Planned for this course</legend>
                <ul className="space-y-2">
                  {plannedReady.map((e) => (
                    <SourceOption
                      key={e.id}
                      entry={e}
                      checked={chosen.has(e.id)}
                      onToggle={() => toggle(e.id)}
                    />
                  ))}
                </ul>
              </fieldset>
            ) : null}
            {plannedWaiting > 0 ? (
              <p className="rounded-xl bg-status-busy/10 px-4 py-3 text-sm text-foreground">
                {plannedWaiting === 1
                  ? "1 planned source is not approved yet."
                  : `${plannedWaiting} planned sources are not approved yet.`}{" "}
                <Link
                  href="/learn?tab=sources&status=proposed"
                  className="font-semibold text-primary underline-offset-4 hover:underline"
                >
                  Approve in Sources to use
                </Link>
              </p>
            ) : null}
            {matching.length > 0 ? (
              <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-bold">For {subjectName}</legend>
                <ul className="space-y-2">
                  {matching.map((e) => (
                    <SourceOption
                      key={e.id}
                      entry={e}
                      checked={chosen.has(e.id)}
                      onToggle={() => toggle(e.id)}
                    />
                  ))}
                </ul>
              </fieldset>
            ) : (
              <p className="rounded-xl border-[1.5px] border-dashed border-locked px-4 py-4 text-sm text-muted-foreground">
                No approved sources for {subjectName} yet.{" "}
                <Link
                  href={`/learn?tab=sources&subject=${encodeURIComponent(subject)}`}
                  className="font-semibold text-primary underline-offset-4 hover:underline"
                >
                  Add sources for {subjectName} in your library first
                </Link>
                {others.length > 0 ? ", or pick from other subjects below." : "."}
              </p>
            )}

            {others.length > 0 ? (
              <div className="space-y-3">
                <button
                  type="button"
                  aria-pressed={showAll}
                  aria-controls={`${headingId}-others`}
                  onClick={() => setShowAll((v) => !v)}
                  className="group inline-flex items-center gap-2.5 rounded-full text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span
                    aria-hidden
                    className="relative h-5 w-9 rounded-full bg-border transition-colors group-aria-pressed:bg-primary"
                  >
                    <span className="absolute top-0.5 left-0.5 size-4 rounded-full bg-card shadow-sm transition-transform group-aria-pressed:translate-x-4" />
                  </span>
                  All subjects
                  <span className="font-normal text-ink-muted">({others.length} more)</span>
                </button>
                {showAll ? (
                  <fieldset id={`${headingId}-others`} className="space-y-2">
                    <legend className="sr-only">Other approved sources</legend>
                    <ul className="space-y-2">
                      {others.map((e) => (
                        <SourceOption
                          key={e.id}
                          entry={e}
                          checked={chosen.has(e.id)}
                          onToggle={() => toggle(e.id)}
                        />
                      ))}
                    </ul>
                  </fieldset>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-border bg-card px-5 py-4 sm:px-6">
            <Button type="submit" disabled={pending || (count === 0 && !optional)} data-autofocus>
              {pending
                ? "Starting..."
                : optional
                  ? count === 0
                    ? "Start with the outline only"
                    : `Start with the outline and ${count} ${count === 1 ? "source" : "sources"}`
                  : count === 0
                    ? "Choose sources to start"
                    : `Start with ${count} ${count === 1 ? "source" : "sources"}`}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            {state.status === "idle" ? null : <FormMessage state={state} className="basis-full" />}
          </div>
        </form>
      ) : null}
    </dialog>
  );
}
