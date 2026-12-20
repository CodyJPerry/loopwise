"use client";

import { useActionState, useEffect, useId, useRef } from "react";
import { FieldError, FormMessage, fieldError } from "@/components/form-message";
import { addLibrarySourceAction } from "@/server/actions/library";
import { SubjectsInput } from "@/components/library/subjects-input";
import { Button } from "@/components/ui/button";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { IDLE } from "@/lib/action-state";
import { subjectsMessage } from "@/lib/library-view";

const FIELD =
  "h-10 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none placeholder:text-ink-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive";
const LABEL = "mb-1.5 block text-sm font-semibold";

/** Add a source by URL. Owner-added entries are approved at once, so the form says so. */
export function AddSourceForm() {
  const [state, action, pending] = useActionState(addLibrarySourceAction, IDLE);
  const id = useId();
  const subjectsError = subjectsMessage(state);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === "success") formRef.current?.reset();
  }, [state]);
  const err = (f: string) => fieldError(state, f);

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="rounded-2xl border border-border bg-card p-5 sm:p-6"
    >
      <h2 id={`${id}-heading`} className="text-[1.0625rem] font-bold tracking-[-0.01em]">
        Add a source
      </h2>
      <p className="mt-1 mb-4 text-sm text-muted-foreground">
        A web page, a video or a PDF link. Sources you add are approved straight away.
      </p>
      <form ref={formRef} onSubmit={submitKeepingValues(action)} className="space-y-4">
        <div>
          <label htmlFor={`${id}-url`} className={LABEL}>
            URL
          </label>
          <input
            id={`${id}-url`}
            name="url"
            type="url"
            required
            inputMode="url"
            autoComplete="off"
            placeholder="https://"
            aria-invalid={err("url") ? true : undefined}
            aria-describedby={err("url") ? `${id}-url-error` : undefined}
            className={FIELD}
          />
          <FieldError id={`${id}-url-error`} message={err("url")} />
        </div>
        <div>
          <label htmlFor={`${id}-title`} className={LABEL}>
            Title
          </label>
          <input
            id={`${id}-title`}
            name="title"
            required
            maxLength={200}
            autoComplete="off"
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
          <SubjectsInput id={`${id}-subjects`} error={subjectsError} />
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
            placeholder="Why you trust it, or what it is good for"
            className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm outline-none placeholder:text-ink-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending}>
            {pending ? "Adding..." : "Add to library"}
          </Button>
          {subjectsError ? null : <FormMessage state={state} className="flex-1" />}
        </div>
      </form>
    </section>
  );
}
