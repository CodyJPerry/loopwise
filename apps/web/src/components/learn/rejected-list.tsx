"use client";

import { useActionState } from "react";
import { Undo2 } from "lucide-react";
import type { LibraryEntry } from "@/server/services/library";
import { reviewLibrarySourceAction } from "@/server/actions/library";
import { KindTag, SubjectChips } from "@/components/library/subject-chips";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { originLabel } from "@/lib/library-view";

function ApproveAfterAll({ entry }: { entry: LibraryEntry }) {
  const [state, approve, pending] = useActionState(
    reviewLibrarySourceAction.bind(null, entry.id, "approve"),
    IDLE,
  );
  return (
    <div className="space-y-1.5">
      <form action={approve}>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={pending}
          aria-label={`Approve ${entry.title} after all`}
        >
          <Undo2 aria-hidden />
          {pending ? "Approving..." : "Approve after all"}
        </Button>
      </form>
      {state.status === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Rejected entries. They are kept so a starter pack or research never proposes them again; the
 * owner can still change their mind here.
 */
export function RejectedList({ entries }: { entries: LibraryEntry[] }) {
  return (
    <ul className="space-y-3">
      {entries.map((entry) => (
        <li
          key={entry.id}
          className="flex flex-wrap items-start gap-x-5 gap-y-3 rounded-xl border border-border bg-card px-5 py-4"
        >
          <div className="min-w-0 flex-[1_1_18rem] space-y-1.5">
            <a
              href={entry.url}
              target="_blank"
              rel="noreferrer noopener"
              className="rounded-sm font-bold leading-snug text-muted-foreground line-through decoration-locked decoration-1 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {entry.title}
              <span className="sr-only"> (rejected, opens in a new tab)</span>
            </a>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
              <span>{entry.domain}</span>
              <span aria-hidden>·</span>
              <KindTag kind={entry.kind} />
              <span aria-hidden>·</span>
              <span>{originLabel(entry.origin)}</span>
            </p>
            <SubjectChips subjects={entry.subjects} />
          </div>
          <ApproveAfterAll entry={entry} />
        </li>
      ))}
    </ul>
  );
}
