"use client";

import { useActionState, useId, useState } from "react";
import { BookmarkPlus } from "lucide-react";
import { FieldError, FormMessage } from "@/components/form-message";
import { SubjectsInput } from "@/components/library/subjects-input";
import { Button } from "@/components/ui/button";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { IDLE } from "@/lib/action-state";
import { subjectsMessage } from "@/lib/library-view";
import { saveSourceToLibraryAction } from "@/server/actions/library";

/**
 * "Save to library" under a web source on a topic: title (prefilled) and subjects, saved as an
 * approved entry and linked to this source. Only shown for web sources not linked yet.
 */
export function SaveToLibrary({
  topicId,
  sourceId,
  title,
}: {
  topicId: string;
  sourceId: string;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    saveSourceToLibraryAction.bind(null, topicId, sourceId),
    IDLE,
  );
  const id = useId();
  const subjectsError = subjectsMessage(state);

  if (state.status === "success") return <FormMessage state={state} className="mt-1" />;

  if (!open) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => setOpen(true)}
        className="-ml-2 mt-1 text-primary"
        aria-label={`Save ${title} to the library`}
      >
        <BookmarkPlus aria-hidden />
        Save to library
      </Button>
    );
  }

  return (
    <form
      onSubmit={submitKeepingValues(action)}
      className="mt-3 space-y-3 rounded-xl border border-border bg-muted/50 p-4"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <div>
        <label htmlFor={`${id}-title`} className="mb-1.5 block text-sm font-semibold">
          Title in the library
        </label>
        <input
          id={`${id}-title`}
          name="title"
          defaultValue={title}
          maxLength={200}
          autoFocus
          className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </div>
      <div>
        <label htmlFor={`${id}-subjects`} className="mb-1.5 block text-sm font-semibold">
          Subjects
        </label>
        <SubjectsInput id={`${id}-subjects`} error={subjectsError} />
        <FieldError id={`${id}-subjects-error`} message={subjectsError} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving..." : "Save to library"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        {state.status === "error" && !subjectsError ? (
          <FormMessage state={state} className="basis-full" />
        ) : null}
      </div>
    </form>
  );
}
