"use client";

import { useActionState } from "react";
import { Check, X } from "lucide-react";
import type { LibraryEntry } from "@/server/services/library";
import { reviewLibrarySourceAction } from "@/server/actions/library";
import { KindTag, SubjectChips } from "@/components/library/subject-chips";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { originLabel } from "@/lib/library-view";

function Decision({ entry }: { entry: LibraryEntry }) {
  const [approveState, approve, approving] = useActionState(
    reviewLibrarySourceAction.bind(null, entry.id, "approve"),
    IDLE,
  );
  const [rejectState, reject, rejecting] = useActionState(
    reviewLibrarySourceAction.bind(null, entry.id, "reject"),
    IDLE,
  );
  const busy = approving || rejecting;
  const error =
    approveState.status === "error"
      ? approveState.message
      : rejectState.status === "error"
        ? rejectState.message
        : null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <form action={approve}>
          <Button type="submit" size="sm" disabled={busy} aria-label={`Approve ${entry.title}`}>
            <Check aria-hidden />
            {approving ? "Approving..." : "Approve"}
          </Button>
        </form>
        <form action={reject}>
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={busy}
            aria-label={`Reject ${entry.title}`}
          >
            <X aria-hidden />
            {rejecting ? "Rejecting..." : "Reject"}
          </Button>
        </form>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Proposed entries waiting for the owner. Nothing proposed reaches a topic until it is approved;
 * a rejected entry is kept so it is never proposed again. Hidden when nothing is waiting.
 */
export function ReviewList({ entries }: { entries: LibraryEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <section
      aria-labelledby="review-heading"
      className="rounded-2xl border border-status-busy/30 bg-card p-5 sm:p-6"
    >
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 id="review-heading" className="text-[1.0625rem] font-bold tracking-[-0.01em]">
          Waiting for your review
        </h2>
        <span className="rounded-full bg-status-busy/10 px-2.5 py-0.5 text-xs font-semibold text-status-busy tabular-nums">
          {entries.length} proposed
        </span>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        Suggestions only. Approve the ones you trust; rejected ones are not suggested again.
      </p>
      <ul className="divide-y divide-border">
        {entries.map((entry) => (
          <li key={entry.id} className="space-y-2.5 py-4 first:pt-0 last:pb-0">
            <div className="space-y-1">
              <a
                href={entry.url}
                target="_blank"
                rel="noreferrer noopener"
                className="rounded-sm font-bold leading-snug hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {entry.title}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                <span>{entry.domain}</span>
                <span aria-hidden>·</span>
                <KindTag kind={entry.kind} />
                <span aria-hidden>·</span>
                <span>{originLabel(entry.origin)}</span>
              </p>
            </div>
            <SubjectChips subjects={entry.subjects} />
            {entry.note ? <p className="text-sm text-muted-foreground">{entry.note}</p> : null}
            <Decision entry={entry} />
          </li>
        ))}
      </ul>
    </section>
  );
}
