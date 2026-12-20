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
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        disabled={pending || busy || conceptIds.length === 0}
        onClick={() =>
          startTransition(async () =>
            setState(await requestPracticeSetAction(topicId, moduleId, conceptIds)),
          )
        }
      >
        {pending ? (
          "Queuing..."
        ) : busy ? (
          "Writing a practice set..."
        ) : (
          <>
            More practice
            <span className="sr-only">: fresh questions on {conceptNames.join(", ")}</span>
          </>
        )}
      </Button>
      {state.status !== "idle" ? <FormMessage state={state} className="w-full" /> : null}
    </>
  );
}
