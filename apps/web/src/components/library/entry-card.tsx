"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { Archive, ExternalLink, Pencil } from "lucide-react";
import { FieldError, FormMessage, fieldError } from "@/components/form-message";
import type { LibraryEntry } from "@/server/services/library";
import { archiveLibrarySourceAction, updateLibrarySourceAction } from "@/server/actions/library";
import { KindTag, SubjectChips } from "@/components/library/subject-chips";
import { SubjectsInput } from "@/components/library/subjects-input";
import { Button } from "@/components/ui/button";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { IDLE } from "@/lib/action-state";
import { usedInLabel, subjectsMessage } from "@/lib/library-view";
import { cn } from "@/lib/utils";

const FIELD =
  "h-10 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive";
const LABEL = "mb-1.5 block text-sm font-semibold";

function EditForm({ entry, onDone }: { entry: LibraryEntry; onDone: () => void }) {
  const [state, action, pending] = useActionState(
    updateLibrarySourceAction.bind(null, entry.id),
    IDLE,
  );
  const id = useId();
  const subjectsError = subjectsMessage(state);
  useEffect(() => {
    if (state.status === "success") onDone();
  }, [state, onDone]);
  const err = (f: string) => fieldError(state, f);
  return (
    <form
      onSubmit={submitKeepingValues(action)}
      className="space-y-4"
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone();
      }}
    >
      <div>
        <label htmlFor={`${id}-title`} className={LABEL}>
          Title
        </label>
        <input
          id={`${id}-title`}
          name="title"
          required
          maxLength={200}
          defaultValue={entry.title}
          autoFocus
          aria-invalid={err("title") ? true : undefined}
          aria-describedby={err("title") ? `${id}-title-error` : undefined}
          className={FIELD}
        />
        <FieldError id={`${id}-title-error`} message={err("title")} />
      </div>
      <div>
        <label htmlFor={`${id}-subjects`} className={LABEL}>
          Subjects
        </label>
        <SubjectsInput
          id={`${id}-subjects`}
          defaultValue={entry.subjects.join(", ")}
          error={subjectsError}
        />
        <FieldError id={`${id}-subjects-error`} message={subjectsError} />
      </div>
      <div>
        <label htmlFor={`${id}-note`} className={LABEL}>
          Note <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <textarea
          id={`${id}-note`}
          name="note"
          rows={2}
          maxLength={500}
          defaultValue={entry.note ?? ""}
          className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving..." : "Save"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {subjectsError ? null : <FormMessage state={state} className="flex-1" />}
      </div>
    </form>
  );
}

function ArchiveButton({ entry }: { entry: LibraryEntry }) {
  const [armed, setArmed] = useState(false);
  const [state, action, pending] = useActionState(
    archiveLibrarySourceAction.bind(null, entry.id),
    IDLE,
  );
  return (
    <form
      action={action}
      onSubmit={(e) => {
        // Two presses: the first arms, the second archives.
        if (!armed) {
          e.preventDefault();
          setArmed(true);
        }
      }}
      className="contents"
    >
      <Button
        type="submit"
        size="sm"
        variant={armed ? "destructive" : "ghost"}
        disabled={pending}
        onBlur={() => setArmed(false)}
        aria-label={armed ? `Press again to archive ${entry.title}` : `Archive ${entry.title}`}
      >
        <Archive aria-hidden />
        {pending ? "Archiving..." : armed ? "Press again to archive" : "Archive"}
      </Button>
      {state.status === "error" ? (
        <p role="alert" className="basis-full text-sm text-destructive">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

/** One approved library entry: what it is, where it is used, and Edit, Archive and Select. */
export function EntryCard({
  entry,
  selected,
  onToggle,
}: {
  entry: LibraryEntry;
  selected: boolean;
  onToggle: (entry: LibraryEntry) => void;
}) {
  const [editing, setEditing] = useState(false);
  const id = useId();
  return (
    <li
      className={cn(
        "rounded-xl border bg-card p-5 transition-[border-color,box-shadow] motion-reduce:transition-none",
        selected
          ? "border-primary shadow-[0_0_0_1px_var(--primary)]"
          : "border-border shadow-[0_1px_2px_rgb(23_32_30/0.04)]",
      )}
    >
      {editing ? (
        <EditForm entry={entry} onDone={() => setEditing(false)} />
      ) : (
        <div className="flex gap-4">
          <div className="pt-0.5">
            <input
              id={`${id}-select`}
              type="checkbox"
              checked={selected}
              onChange={() => onToggle(entry)}
              className="size-5 cursor-pointer rounded accent-primary"
            />
            <label htmlFor={`${id}-select`} className="sr-only">
              Select {entry.title} for a new topic
            </label>
          </div>
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="space-y-1">
              <a
                href={entry.url}
                target="_blank"
                rel="noreferrer noopener"
                className="group rounded-sm text-[1.0625rem] leading-snug font-bold tracking-[-0.01em] text-balance hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {entry.title}
                <ExternalLink
                  aria-hidden
                  className="ml-1.5 inline size-3.5 -translate-y-px align-baseline text-ink-muted group-hover:text-primary"
                />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                <span className="truncate">{entry.domain}</span>
                <span aria-hidden>·</span>
                <KindTag kind={entry.kind} />
                <span aria-hidden>·</span>
                <span>{usedInLabel(entry.usedInTopics)}</span>
              </p>
            </div>
            <SubjectChips subjects={entry.subjects} />
            {entry.note ? <p className="text-sm text-muted-foreground">{entry.note}</p> : null}
            <div className="-ml-2.5 flex flex-wrap items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setEditing(true)}
                aria-label={`Edit ${entry.title}`}
              >
                <Pencil aria-hidden />
                Edit
              </Button>
              <ArchiveButton entry={entry} />
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
