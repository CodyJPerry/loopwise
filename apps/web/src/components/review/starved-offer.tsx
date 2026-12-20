"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/form-message";
import { IDLE, type ActionState } from "@/lib/action-state";
import { plural } from "@/lib/format";
import { requestReviewQuestionsAction } from "@/server/actions/review";

type StarvedOfferProps = {
  concepts: { conceptId: string; name: string; moduleId: string }[];
  /** REVIEW_REUSE_MIN_DAYS: why the saved questions are resting. */
  reuseDays: number;
};

/**
 * Concepts that are due but whose saved questions were all answered recently. Writing new ones
 * costs one Claude call per module, so it only ever happens on this click.
 */
export function StarvedOffer({ concepts, reuseDays }: StarvedOfferProps) {
  const [state, setState] = useState<ActionState>(IDLE);
  const [pending, startTransition] = useTransition();
  if (concepts.length === 0) return null;
  const modules = new Set(concepts.map((c) => c.moduleId)).size;
  const queued = state.status === "success";

  return (
    <div className="space-y-3 rounded-xl border-[1.5px] border-dashed border-locked px-5 py-4 sm:px-6">
      <p className="text-[1.0625rem] leading-snug font-bold">
        {plural(concepts.length, "concept")} {concepts.length === 1 ? "has" : "have"} no fresh
        questions left.
      </p>
      <p className="max-w-prose text-sm text-muted-foreground">
        {concepts.map((c) => c.name).join(", ")}. Every saved question on{" "}
        {concepts.length === 1 ? "it" : "them"} was answered in the last {plural(reuseDays, "day")},
        and a review right after an answer measures nothing. New questions take{" "}
        {modules === 1 ? "one Claude call" : `${modules} Claude calls, one per module`}.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={pending || queued}
          onClick={() =>
            startTransition(async () =>
              setState(await requestReviewQuestionsAction(concepts.map((c) => c.conceptId))),
            )
          }
        >
          {pending
            ? "Queuing..."
            : queued
              ? "Writing new questions..."
              : `Write new review questions for ${plural(concepts.length, "concept")}`}
        </Button>
      </div>
      {state.status !== "idle" ? <FormMessage state={state} /> : null}
    </div>
  );
}
