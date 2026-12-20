"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { isRetryNote } from "@/lib/live-status";
import { generateModuleQuizAction } from "@/server/actions/generation";
import type { QuizStatus } from "@/server/services/generation";
import type { TopicStatus } from "@/server/services/status";

const POLL_MS = 2500;

type QuizWaitingProps = {
  topicId: string;
  moduleId: string;
  status: Exclude<QuizStatus, "ready">;
  error: string | null;
};

/**
 * Shown until the module's quiz exists. Queues it once if nobody has (the action is idempotent),
 * then polls the topic status and re-renders the page when this module's quiz state changes.
 */
export function QuizWaiting({ topicId, moduleId, status, error }: QuizWaitingProps) {
  const router = useRouter();
  const [queueError, setQueueError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const queuedOnce = useRef(false);

  function queue() {
    startTransition(async () => {
      const result = await generateModuleQuizAction(topicId, moduleId);
      setQueueError(result.status === "error" ? result.message : null);
      if (result.status === "success") router.refresh();
    });
  }

  useEffect(() => {
    if (status !== "none" || queuedOnce.current) return;
    queuedOnce.current = true;
    queue();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- queue once on mount
  }, [status]);

  useEffect(() => {
    if (status !== "generating") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(`/api/topics/${topicId}/status`, { cache: "no-store" });
        if (response.ok) {
          const next = (await response.json()) as TopicStatus;
          const mod = next.modules.find((m) => m.id === moduleId);
          if (!cancelled && mod && (mod.quizStatus !== status || mod.quizError !== error)) {
            router.refresh();
            return;
          }
        }
      } catch {
        // Keep waiting; a dropped poll is not worth alarming anyone about.
      }
      if (!cancelled) timer = setTimeout(poll, POLL_MS);
    }
    timer = setTimeout(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [status, error, topicId, moduleId, router]);

  if (status === "failed") {
    return (
      <div role="alert" className="space-y-4">
        <p className="text-[0.9375rem] text-destructive">
          {error ?? "The quiz could not be written."}
        </p>
        <Button type="button" onClick={queue} disabled={pending}>
          {pending ? "Queuing..." : "Try writing it again"}
        </Button>
        {queueError ? <p className="text-sm text-destructive">{queueError}</p> : null}
      </div>
    );
  }

  return (
    <div role="status" className="space-y-1.5 rounded-xl border border-border bg-card p-5 sm:p-6">
      <p className="flex items-center gap-2.5 text-[1.0625rem] font-bold">
        <span
          aria-hidden
          className="size-2 animate-pulse rounded-full bg-status-busy motion-reduce:animate-none"
        />
        Writing questions from your sources...
      </p>
      <p className="text-sm text-muted-foreground">
        {error && isRetryNote(error)
          ? `Paused: ${error}`
          : "This takes about a minute. The first question appears here as soon as the quiz is ready."}
      </p>
      {queueError ? <p className="text-sm text-destructive">{queueError}</p> : null}
    </div>
  );
}
