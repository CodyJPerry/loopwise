"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { TEXTAREA } from "@/components/programs/program-fields";
import { Button } from "@/components/ui/button";
import { IDLE, type ActionState } from "@/lib/action-state";
import { REDRAFT_INSTRUCTION_MAX_LENGTH } from "@/lib/program-draft";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { redraftCourseAction } from "@/server/actions/program-drafts";

/**
 * "Redraft this course": one Claude call that replaces a single course, keeping its position and
 * every other course. Mounted per open (keyed by the caller), so each open starts empty.
 */
export function DraftRedraftDialog({
  draftId,
  index,
  title,
  lastInstruction,
  onClose,
}: {
  draftId: string;
  /** 0-based course index; null keeps the dialog closed. */
  index: number | null;
  title: string;
  lastInstruction?: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [length, setLength] = useState(lastInstruction?.length ?? 0);
  const [state, action, pending] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await redraftCourseAction(prev, formData);
    if (result.status === "success") {
      onClose();
      router.refresh(); // shows the running redraft and starts the page's polling
    }
    return result;
  }, IDLE);
  const open = index !== null;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>("textarea")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={headingId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-background p-0 text-foreground shadow-[0_24px_60px_-20px_rgb(23_32_30/0.45)] backdrop:bg-scrim backdrop:backdrop-blur-[2px]"
    >
      {index !== null ? (
        <form onSubmit={submitKeepingValues(action)}>
          <input type="hidden" name="draftId" value={draftId} />
          <input type="hidden" name="index" value={index} />
          <div className="flex items-start justify-between gap-4 border-b border-border bg-card px-5 py-4 sm:px-6">
            <div className="min-w-0">
              <p className="text-[0.8125rem] font-bold text-primary">Course {index + 1}</p>
              <h2 id={headingId} className="text-lg font-extrabold tracking-[-0.02em] text-balance">
                Redraft {title || "this course"}
              </h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Claude rewrites this course only. Its place in the order and the other courses stay
                as they are.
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
          <div className="px-5 py-5 sm:px-6">
            <label htmlFor={`${headingId}-instruction`} className="mb-1.5 block text-sm font-bold">
              What should change?{" "}
              <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <textarea
              id={`${headingId}-instruction`}
              name="instruction"
              rows={4}
              maxLength={REDRAFT_INSTRUCTION_MAX_LENGTH}
              defaultValue={lastInstruction}
              onChange={(e) => setLength(e.currentTarget.value.length)}
              placeholder="More hands-on, and cover testing with Vitest."
              aria-describedby={`${headingId}-count`}
              className={TEXTAREA}
            />
            <p
              id={`${headingId}-count`}
              className="mt-1 text-right font-mono text-xs text-ink-muted"
            >
              {length} / {REDRAFT_INSTRUCTION_MAX_LENGTH}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-border bg-card px-5 py-4 sm:px-6">
            <Button type="submit" disabled={pending}>
              {pending ? "Starting..." : "Redraft this course"}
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
