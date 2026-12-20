"use client";

import { useActionState, useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { FieldError, FormMessage, fieldError } from "@/components/form-message";
import { displaySubject } from "@/lib/subjects";
import type { LibraryEntry } from "@/server/services/library";
import { startTopicFromLibraryAction } from "@/server/actions/library";
import { Button } from "@/components/ui/button";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { IDLE } from "@/lib/action-state";
import { DEPTH_COPY, DEPTH_KEYS } from "@/lib/depths";
import { suggestedTopicTitle } from "@/lib/library-view";
import { cn } from "@/lib/utils";

const FIELD =
  "h-11 w-full rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive";
const LABEL = "mb-1.5 block text-sm font-semibold";

/**
 * "Start a topic" as a modal dialog. A native <dialog> opened with showModal(): focus moves in,
 * the page behind is inert, Escape closes it and focus returns to the button that opened it.
 * On success the real action redirects to the new topic.
 */
export function StartTopicDialog({
  open,
  entries,
  onClose,
}: {
  open: boolean;
  entries: LibraryEntry[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, action, pending] = useActionState(startTopicFromLibraryAction, IDLE);
  const id = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // showModal focuses the first control (Close); the title is the field to start on.
      dialog.querySelector<HTMLInputElement>('input[name="title"]')?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const err = (f: string) => fieldError(state, f);
  const title = suggestedTopicTitle(entries, displaySubject);

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself, outside the panel) closes it.
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-0 text-foreground shadow-[0_24px_60px_-20px_rgb(23_32_30/0.45)] backdrop:bg-foreground/40 backdrop:backdrop-blur-[2px]"
    >
      {open ? (
        <form onSubmit={submitKeepingValues(action)} className="space-y-5 p-5 sm:p-7">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id={`${id}-heading`} className="text-xl font-extrabold tracking-[-0.02em]">
                Start a topic
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                With {entries.length} {entries.length === 1 ? "source" : "sources"} from your
                library. Each is read and cited like any other source.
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

          <ul className="space-y-1.5 rounded-xl bg-muted px-4 py-3 text-sm">
            {entries.map((e) => (
              <li key={e.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-semibold">{e.title}</span>
                <span className="shrink-0 text-xs text-ink-muted">{e.domain}</span>
                <input type="hidden" name="librarySourceIds" value={e.id} />
              </li>
            ))}
          </ul>

          <div>
            <label htmlFor={`${id}-title`} className={LABEL}>
              Title
            </label>
            <input
              id={`${id}-title`}
              name="title"
              required
              maxLength={200}
              defaultValue={title}
              autoComplete="off"
              placeholder="What do you want to understand?"
              aria-invalid={err("title") ? true : undefined}
              aria-describedby={err("title") ? `${id}-title-error` : undefined}
              className={cn(FIELD, "font-semibold")}
            />
            <FieldError id={`${id}-title-error`} message={err("title")} />
          </div>

          <fieldset>
            <legend className={LABEL}>Depth</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {DEPTH_KEYS.map((depth) => (
                <label
                  key={depth}
                  className="cursor-pointer rounded-lg border-[1.5px] border-border p-3 transition-colors hover:border-primary/40 has-checked:border-primary has-checked:bg-teal-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
                >
                  <input
                    type="radio"
                    name="depth"
                    value={depth}
                    defaultChecked={depth === "learn"}
                    className="sr-only"
                  />
                  <span className="block text-sm font-bold">{DEPTH_COPY[depth].label}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                    {DEPTH_COPY[depth].blurb}
                  </span>
                </label>
              ))}
            </div>
            <FieldError id={`${id}-depth-error`} message={err("depth")} />
          </fieldset>

          <div>
            <label htmlFor={`${id}-goal`} className={LABEL}>
              Goal <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <textarea
              id={`${id}-goal`}
              name="goal"
              rows={2}
              maxLength={1000}
              placeholder="What should you be able to do when you are done?"
              className="w-full rounded-lg border border-input bg-card px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="lg" disabled={pending}>
              {pending ? "Creating..." : "Create topic"}
            </Button>
            <Button type="button" size="lg" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            {state.status === "idle" ? null : <FormMessage state={state} className="basis-full" />}
          </div>
        </form>
      ) : null}
    </dialog>
  );
}
