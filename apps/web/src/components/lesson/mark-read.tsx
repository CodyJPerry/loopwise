"use client";

import { useActionState } from "react";
import { ArrowRight } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { markLessonReadAction } from "@/server/actions/lessons";

/**
 * "Mark as read and continue": records the read (idempotent) and the action moves on to the next
 * lesson, or back to the module after the last one. Errors are announced next to the button.
 */
export function MarkRead({
  lessonId,
  moduleId,
  read,
  nextPosition,
}: {
  lessonId: string;
  moduleId: string;
  read: boolean;
  /** The next lesson's position, or null on the last lesson. */
  nextPosition: number | null;
}) {
  const [state, action, pending] = useActionState(markLessonReadAction, IDLE);
  const label =
    nextPosition === null
      ? read
        ? "Back to the module"
        : "Mark as read and finish"
      : read
        ? `Continue to lesson ${nextPosition}`
        : "Mark as read and continue";

  return (
    <form onSubmit={submitKeepingValues(action)} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="lessonId" value={lessonId} />
      <input type="hidden" name="moduleId" value={moduleId} />
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Saving..." : label}
        <ArrowRight aria-hidden />
      </Button>
      {state.status === "error" ? <FormMessage state={state} className="basis-full" /> : null}
    </form>
  );
}
