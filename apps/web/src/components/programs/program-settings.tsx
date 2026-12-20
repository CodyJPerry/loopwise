"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { Trash2, X } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { deleteProgramAction, updateProgramAction } from "@/server/actions/programs";
import type { ProgramDetail } from "@/server/services/programs";
import { ProgramFields } from "@/components/programs/program-fields";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { plural } from "@/lib/format";
import { submitKeepingValues } from "@/lib/submit-keeping-values";

/** Title, subject, depth and goal of an existing program. */
export function ProgramSettings({
  program,
  subjects,
}: {
  program: Pick<ProgramDetail, "id" | "title" | "subject" | "depth" | "goal">;
  subjects: string[];
}) {
  const id = useId();
  const [state, action, pending] = useActionState(updateProgramAction, IDLE);
  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};

  return (
    <form onSubmit={submitKeepingValues(action)} className="space-y-5">
      <input type="hidden" name="programId" value={program.id} />
      <ProgramFields id={id} subjects={subjects} errors={errors} defaults={program} compact />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Saving..." : "Save settings"}
        </Button>
        {state.status === "idle" ? null : <FormMessage state={state} className="basis-full" />}
      </div>
    </form>
  );
}

/**
 * Delete with a confirm step in a modal dialog. The confirm says plainly that the courses' topics
 * stay, as standalone topics, with everything learned in them.
 */
export function DeleteProgram({
  program,
}: {
  program: Pick<ProgramDetail, "id" | "title" | "courses">;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(deleteProgramAction, IDLE);
  const topicCount = program.courses.filter((c) => c.topicId !== null).length;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // The safe choice gets focus first.
      dialog.querySelector<HTMLButtonElement>("[data-cancel]")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function close() {
    setOpen(false);
    opener.current?.focus();
  }

  return (
    <>
      <Button
        ref={opener}
        type="button"
        variant="ghost"
        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={() => setOpen(true)}
      >
        <Trash2 aria-hidden />
        Delete program
      </Button>
      <dialog
        ref={ref}
        aria-labelledby={headingId}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-0 text-foreground shadow-[0_24px_60px_-20px_rgb(23_32_30/0.45)] backdrop:bg-foreground/40 backdrop:backdrop-blur-[2px]"
      >
        {open ? (
          <form onSubmit={submitKeepingValues(action)} className="space-y-4 p-5 sm:p-6">
            <input type="hidden" name="programId" value={program.id} />
            <div className="flex items-start justify-between gap-4">
              <h2 id={headingId} className="text-lg font-extrabold tracking-[-0.02em] text-balance">
                Delete {program.title}?
              </h2>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                onClick={close}
                aria-label="Close"
              >
                <X aria-hidden />
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              The program and its {plural(program.courses.length, "course")} are removed.{" "}
              {topicCount > 0 ? (
                <strong className="font-semibold text-foreground">
                  {topicCount === 1
                    ? "The 1 started topic is kept as a standalone topic, with its sources, progress and reviews."
                    : `The ${topicCount} started topics are kept as standalone topics, with their sources, progress and reviews.`}
                </strong>
              ) : (
                "No course has started, so no topic is affected."
              )}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="destructive" disabled={pending}>
                {pending ? "Deleting..." : "Delete program"}
              </Button>
              <Button type="button" variant="ghost" onClick={close} data-cancel>
                Keep it
              </Button>
              {state.status === "error" ? (
                <FormMessage state={state} className="basis-full" />
              ) : null}
            </div>
          </form>
        ) : null}
      </dialog>
    </>
  );
}
