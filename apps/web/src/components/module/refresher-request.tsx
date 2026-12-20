"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/form-message";
import { IDLE, type ActionState } from "@/lib/action-state";
import { requestRefresherAction } from "@/server/actions/review";

/** "Refresher practice": one Claude call, only on this click. Disabled while a set is being written. */
export function RefresherRequest({
  moduleId,
  busy,
  again,
}: {
  moduleId: string;
  busy: boolean;
  /** A refresher set already exists: the button offers a fresh one. */
  again: boolean;
}) {
  const [state, setState] = useState<ActionState>(IDLE);
  const [pending, startTransition] = useTransition();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          type="button"
          variant={again ? "outline" : "default"}
          size="lg"
          className="px-5"
          disabled={pending || busy}
          onClick={() =>
            startTransition(async () => setState(await requestRefresherAction(moduleId)))
          }
        >
          {pending
            ? "Queuing..."
            : busy
              ? "Writing refresher practice..."
              : again
                ? "New refresher practice"
                : "Refresher practice"}
        </Button>
        <span className="text-sm text-muted-foreground">
          A short set on just these concepts. One Claude call.
        </span>
      </div>
      {state.status !== "idle" ? <FormMessage state={state} /> : null}
    </div>
  );
}
