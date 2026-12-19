"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/form-message";
import { IDLE, type ActionState } from "@/lib/action-state";
import { requestPracticeSetAction } from "@/server/actions/assessments";

type MorePracticeProps = {
  topicId: string;
  moduleId: string;
  conceptIds: string[];
  conceptNames: string[];
  /** A targeted set is already being written: one at a time keeps usage calm. */
  busy: boolean;
};

export function MorePractice({
  topicId,
  moduleId,
  conceptIds,
  conceptNames,
  busy,
}: MorePracticeProps) {
  const [state, setState] = useState<ActionState>(IDLE);
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={pending || busy || conceptIds.length === 0}
          onClick={() =>
            startTransition(async () =>
              setState(await requestPracticeSetAction(topicId, moduleId, conceptIds)),
            )
          }
        >
          {pending
            ? "Queuing..."
            : busy
              ? "Writing a practice set..."
              : "More practice on these concepts"}
        </Button>
        <span className="text-sm text-muted-foreground">
          Fresh questions on {conceptNames.join(", ")}.
        </span>
      </div>
      {state.status !== "idle" ? <FormMessage state={state} /> : null}
    </div>
  );
}
