"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { isRetryNote } from "@/lib/live-status";
import { ensureLessonsAction, retryLessonsAction } from "@/server/actions/lessons";

type LessonsRequestProps = {
  moduleId: string;
  /** none: never requested (queue it now). generating: wait. failed: offer a retry. */
  status: "none" | "generating" | "failed";
  error: string | null;
};

/**
 * The Lessons section before lessons exist: queues them on first view (idempotent server-side),
 * shows the writing state, and offers a retry after a failure. LiveRefresh on the page re-renders
 * it once the lessons are ready.
 */
export function LessonsRequest({ moduleId, status, error }: LessonsRequestProps) {
  const router = useRouter();
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const queuedOnce = useRef(false);

  function run(action: (moduleId: string) => ReturnType<typeof ensureLessonsAction>) {
    startTransition(async () => {
      const result = await action(moduleId);
      setActionError(result.status === "error" ? result.message : null);
      // A queue failure marks the row failed server-side; show that state either way.
      router.refresh();
    });
  }

  useEffect(() => {
    if (status !== "none" || queuedOnce.current) return;
    queuedOnce.current = true;
    run(ensureLessonsAction);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- queue once on first view
  }, [status]);

  if (status === "failed") {
    return (
      <div role="alert" className="space-y-3">
        <p className="text-[0.9375rem] font-semibold">Lessons could not be written.</p>
        <p className="text-sm text-muted-foreground">
          {error ?? "Something went wrong while writing them."} The quiz and practice stay locked
          until the lessons exist and are read.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => run(retryLessonsAction)}
          disabled={pending}
        >
          {pending ? "Queuing..." : "Try again"}
        </Button>
        {actionError && actionError !== error ? (
          <p className="text-sm text-destructive">{actionError}</p>
        ) : null}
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
        Writing your lessons...
      </p>
      <p className="text-sm text-muted-foreground">
        {error && isRetryNote(error)
          ? `Paused: ${error}`
          : "A few short lessons that teach this module from your sources, easiest first. About a minute."}
      </p>
      {actionError ? <p className="text-sm text-destructive">{actionError}</p> : null}
    </div>
  );
}
