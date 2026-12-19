"use client";

import { useActionState, useId, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FieldError, FormMessage, fieldError } from "@/components/form-message";
import { IDLE, type ActionState } from "@/lib/action-state";
import { retrySourceAction, submitTranscriptAction } from "@/server/actions/sources";

type SourceRef = { topicId: string; sourceId: string };

/** Shown under a video with no captions: paste the transcript and ingestion resumes. */
export function TranscriptForm({ topicId, sourceId }: SourceRef) {
  const [state, formAction, pending] = useActionState(
    submitTranscriptAction.bind(null, topicId, sourceId),
    IDLE,
  );
  const id = useId();
  const error = fieldError(state, "text");

  return (
    <form action={formAction} className="mt-3 space-y-2">
      <label htmlFor={`${id}-transcript`} className="block text-sm text-muted-foreground">
        No captions were found for this video. Paste its transcript (timestamps like 12:40 help
        citations) and it will be read from that.
      </label>
      <Textarea
        id={`${id}-transcript`}
        name="text"
        required
        rows={5}
        placeholder="0:00 Welcome to..."
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-transcript-error` : undefined}
        className="max-h-72 bg-card/60 text-base md:text-base"
      />
      <FieldError id={`${id}-transcript-error`} message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Use this transcript"}
        </Button>
        <FormMessage state={state} className="flex-1" />
      </div>
    </form>
  );
}

export function RetryButton({ topicId, sourceId }: SourceRef) {
  const [state, setState] = useState<ActionState>(IDLE);
  const [pending, startTransition] = useTransition();

  return (
    <span className="mt-2 inline-flex flex-wrap items-center gap-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() =>
          startTransition(async () => setState(await retrySourceAction(topicId, sourceId)))
        }
      >
        {pending ? "Retrying..." : "Retry"}
      </Button>
      {state.status === "error" ? <FormMessage state={state} /> : null}
    </span>
  );
}
