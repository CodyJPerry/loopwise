import Link from "next/link";
import { cn } from "@/lib/utils";
import type { PracticeSetSummary } from "@/server/services/practice-sets";

const REASON_LABEL: Record<PracticeSetSummary["reason"], string> = {
  targeted: "Targeted practice",
  prescription: "Prescribed practice",
  refresher: "Refresher practice",
  review: "Review questions",
};

export function PracticeSetList({
  topicId,
  moduleId,
  sets,
}: {
  topicId: string;
  moduleId: string;
  sets: PracticeSetSummary[];
}) {
  if (sets.length === 0) return null;
  return (
    <ol className="space-y-3">
      {sets.map((set, index) => {
        const href = `/topics/${topicId}/modules/${moduleId}/practice/${set.id}`;
        const done = set.itemCount > 0 && set.answeredCount >= set.itemCount;
        return (
          <li
            key={set.id}
            className="relative flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-4"
          >
            <span className="marginalia top-0.5" aria-hidden>
              P{index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-lg leading-snug">
                {set.status === "ready" ? (
                  <Link
                    href={href}
                    className="decoration-margin/70 decoration-1 underline-offset-4 hover:underline"
                  >
                    {REASON_LABEL[set.reason]}
                  </Link>
                ) : (
                  REASON_LABEL[set.reason]
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                {set.concepts.map((c) => c.name).join(", ")}
              </p>
              {set.status === "failed" ? (
                <p className="text-sm text-destructive italic">
                  {set.error ?? "This set could not be written."}
                </p>
              ) : null}
            </div>
            <span
              className={cn(
                "shrink-0 font-mono text-[0.7rem] tracking-wide",
                set.status === "generating"
                  ? "text-status-busy"
                  : done
                    ? "text-status-ready"
                    : "text-muted-foreground",
              )}
            >
              {set.status === "generating"
                ? "Writing questions..."
                : set.status === "failed"
                  ? "Not written"
                  : done
                    ? `All ${set.itemCount} answered`
                    : `${set.answeredCount} of ${set.itemCount} answered`}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
