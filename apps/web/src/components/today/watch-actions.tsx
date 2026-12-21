"use client";

import { useActionState } from "react";
import { Check, ExternalLink } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { Button, buttonVariants } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { cn } from "@/lib/utils";
import { setLessonWatchedAction } from "@/server/actions/companion";

type WatchActionsProps = {
  lessonId: string;
  /** The lesson's page on the course site; it opens in a new tab. */
  url: string;
  /** Spoken with the buttons, so "Watch" and "Mark watched" name their lesson. */
  lessonTitle: string;
  /** lead: the Next up card (large, solid Watch). queue: a compact row under it. */
  tone: "lead" | "queue";
};

/**
 * The two actions of a watch-lesson step: open the lesson on the course site, and mark it watched
 * from Today. The action revalidates Today, so the next lesson replaces this one on success.
 */
export function WatchActions({ lessonId, url, lessonTitle, tone }: WatchActionsProps) {
  const [state, action, pending] = useActionState(setLessonWatchedAction, IDLE);
  const lead = tone === "lead";
  const size = lead ? "lg" : "default";

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        // cn (tailwind-merge) drops the base border classes the outline variant overrides.
        className={cn(buttonVariants({ size, variant: lead ? "default" : "outline" }))}
      >
        Watch
        <span className="sr-only"> {lessonTitle} on the course site (opens in a new tab)</span>
        <ExternalLink aria-hidden data-icon="inline-end" />
      </a>
      <form onSubmit={submitKeepingValues(action)}>
        <input type="hidden" name="lessonId" value={lessonId} />
        <input type="hidden" name="watched" value="true" />
        <Button
          type="submit"
          size={size}
          variant="ghost"
          disabled={pending}
          className={cn("text-primary", lead ? "" : "px-3")}
        >
          <Check aria-hidden data-icon="inline-start" />
          {pending ? "Saving..." : "Mark watched"}
          <span className="sr-only"> {lessonTitle}</span>
        </Button>
      </form>
      {state.status === "error" ? <FormMessage state={state} className="basis-full" /> : null}
    </div>
  );
}
