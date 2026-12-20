"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { reviewHref } from "@/lib/review";
import { startReviewAction } from "@/server/actions/review";

type StartReviewProps = {
  /** Scopes the session to one topic (`/review?topic=`). */
  topicId?: string;
  /** An unfinished session: resuming it is a plain link, nothing to create. */
  openSessionId: string | null;
  size?: "default" | "lg";
};

/** Starts today's review (or resumes the open one) and opens it on /review. */
export function StartReview({ topicId, openSessionId, size = "lg" }: StartReviewProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (openSessionId) {
    return (
      <Link
        href={reviewHref({ sessionId: openSessionId })}
        className={buttonVariants({ size, className: "px-5" })}
      >
        Resume review →
      </Link>
    );
  }

  function start() {
    setError(null);
    startTransition(async () => {
      const outcome = await startReviewAction(topicId);
      if (outcome.status === "error") {
        setError(outcome.message);
        return;
      }
      router.push(reviewHref({ sessionId: outcome.sessionId }));
    });
  }

  return (
    <div className="space-y-2">
      <Button type="button" size={size} onClick={start} disabled={pending} className="px-5">
        {pending ? (
          <>
            <span
              aria-hidden
              className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
            Picking questions...
          </>
        ) : (
          "Start review →"
        )}
      </Button>
      {error ? (
        <p role="alert" className="text-[0.95rem] text-destructive italic">
          {error}
        </p>
      ) : null}
    </div>
  );
}
