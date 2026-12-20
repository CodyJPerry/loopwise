"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { isRetryNote } from "@/lib/live-status";
import { ensureStudyGuideAction } from "@/server/actions/study-guides";

type StudyGuideRequestProps = {
  topicId: string;
  moduleId: string;
  /** null: never requested (queue it now). generating: wait. failed: offer a retry. */
  status: "generating" | "failed" | null;
  error: string | null;
};

/** Queues the guide on first view (idempotent server-side), and offers a retry after a failure. */
export function StudyGuideRequest({ topicId, moduleId, status, error }: StudyGuideRequestProps) {
  const [queueError, setQueueError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const queuedOnce = useRef(false);

  function queue() {
    startTransition(async () => {
      const result = await ensureStudyGuideAction(topicId, moduleId);
      setQueueError(result.status === "error" ? result.message : null);
    });
  }

  useEffect(() => {
    if (status !== null || queuedOnce.current) return;
    queuedOnce.current = true;
    queue();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- queue once on first view
  }, [status]);

  if (status === "failed") {
    return (
      <div role="alert" className="space-y-3">
        <p className="text-sm text-destructive">
          {error ?? "The study guide could not be written."}
        </p>
        <Button type="button" variant="outline" onClick={queue} disabled={pending}>
          {pending ? "Queuing..." : "Write the study guide again"}
        </Button>
        {queueError ? <p className="text-sm text-destructive">{queueError}</p> : null}
      </div>
    );
  }

  return (
    <div role="status" className="space-y-1.5">
      <p className="flex items-center gap-2.5 text-[0.9375rem] font-semibold">
        <span
          aria-hidden
          className="size-2 animate-pulse rounded-full bg-status-busy motion-reduce:animate-none"
        />
        Writing your study guide from the sources...
      </p>
      <p className="text-sm text-muted-foreground">
        {error && isRetryNote(error)
          ? `Paused: ${error}`
          : "It lists what the assessment will cover and which passages to read. About a minute."}
      </p>
      {queueError ? <p className="text-sm text-destructive">{queueError}</p> : null}
    </div>
  );
}
