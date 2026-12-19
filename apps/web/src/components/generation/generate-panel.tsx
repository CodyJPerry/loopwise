"use client";

import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/form-message";
import { IDLE, type ActionState } from "@/lib/action-state";
import { isRetryNote } from "@/lib/live-status";
import { cn } from "@/lib/utils";
import { startGenerationAction } from "@/server/actions/generation";
import type { GenerationStatus } from "@/server/services/generation";

type GeneratePanelProps = {
  topicId: string;
  status: GenerationStatus;
  error: string | null;
  readySources: number;
  busySources: number;
  hasMap: boolean;
};

const STEPS = [
  { key: "mapping", label: "Map the concepts" },
  { key: "pathing", label: "Order the learning path" },
] as const;

const CONFIRM_WINDOW_MS = 4000;

function Steps({ status }: { status: "mapping" | "pathing" }) {
  const current = STEPS.findIndex((s) => s.key === status);
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tracking-wide">
      {STEPS.map((step, index) => {
        const state = index < current ? "done" : index === current ? "current" : "todo";
        return (
          <li
            key={step.key}
            aria-current={state === "current" ? "step" : undefined}
            className={cn(
              "inline-flex items-center gap-2",
              state === "todo" ? "text-muted-foreground/70" : "text-foreground",
            )}
          >
            {index > 0 ? (
              <span aria-hidden className="text-muted-foreground/50">
                →
              </span>
            ) : null}
            <span
              aria-hidden
              className={cn(
                "inline-block size-2 rounded-full border",
                state === "done" && "border-status-ready bg-status-ready",
                state === "current" && "animate-pulse border-status-busy bg-status-busy",
                state === "todo" && "border-current",
              )}
            />
            {step.label}
            <span className="sr-only">
              {state === "done" ? "(done)" : state === "current" ? "(in progress)" : "(next)"}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function blockedReason({ readySources, busySources }: GeneratePanelProps): string | null {
  if (busySources > 0) return "Waiting for your sources to finish reading.";
  if (readySources === 0) return "Add a source and let it finish reading first.";
  return null;
}

export function GeneratePanel(props: GeneratePanelProps) {
  const { topicId, status, error, hasMap } = props;
  const [result, setResult] = useState<ActionState>(IDLE);
  const [pending, startTransition] = useTransition();
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), CONFIRM_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  function start() {
    if (hasMap && !armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    startTransition(async () => setResult(await startGenerationAction(topicId)));
  }

  if (status === "mapping" || status === "pathing") {
    return (
      <div className="space-y-3 rounded-md border border-border bg-card/60 px-4 py-4" role="status">
        <p className="font-display text-lg italic">
          {status === "mapping"
            ? "Reading your sources for the key ideas..."
            : "Arranging the concepts into modules..."}
        </p>
        <Steps status={status} />
        {error ? (
          <p className="text-sm text-muted-foreground italic">
            {isRetryNote(error) ? `Paused: ${error}` : error}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            This usually takes a minute or two. You can leave this page.
          </p>
        )}
      </div>
    );
  }

  const blocked = blockedReason(props);
  const label = pending
    ? "Starting..."
    : status === "failed"
      ? "Try again"
      : hasMap
        ? armed
          ? "Press again to replace the map"
          : "Regenerate"
        : "Generate concept map and path";

  return (
    <div className="space-y-3">
      {status === "failed" ? (
        <p role="alert" className="text-destructive italic">
          {error ?? "Generation failed."}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size={hasMap ? "sm" : "lg"}
          variant={hasMap ? (armed ? "destructive" : "ghost") : "default"}
          disabled={pending || blocked !== null}
          onClick={start}
          className={hasMap ? undefined : "px-4"}
        >
          {label}
        </Button>
        {blocked && !hasMap ? (
          <span className="text-sm text-muted-foreground italic">{blocked}</span>
        ) : null}
        {result.status === "error" ? <FormMessage state={result} className="flex-1" /> : null}
      </div>
    </div>
  );
}
