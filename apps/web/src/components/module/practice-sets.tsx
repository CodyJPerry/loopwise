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
    <ol className="space-y-2">
      {sets.map((set) => {
        const href = `/topics/${topicId}/modules/${moduleId}/practice/${set.id}`;
        const done = set.itemCount > 0 && set.answeredCount >= set.itemCount;
        const ready = set.status === "ready";
        const progress =
          set.status === "generating"
            ? "Writing questions..."
            : set.status === "failed"
              ? "Not written"
              : done
                ? `All ${set.itemCount} answered`
                : `${set.answeredCount} of ${set.itemCount} answered`;
        const body = (
          <>
            <span className="min-w-0 flex-1">
              <span className="block text-[0.9375rem] font-semibold">
                {REASON_LABEL[set.reason]}
              </span>
              <span className="block text-[0.8125rem] text-muted-foreground">
                {set.concepts.map((c) => c.name).join(", ")}
              </span>
              {set.status === "failed" ? (
                <span className="block text-[0.8125rem] text-destructive">
                  {set.error ?? "This set could not be written."}
                </span>
              ) : null}
            </span>
            <span
              className={cn(
                "shrink-0 text-[0.8125rem] font-semibold",
                set.status === "generating"
                  ? "text-status-busy"
                  : done
                    ? "text-primary"
                    : "text-muted-foreground",
              )}
            >
              {progress}
            </span>
          </>
        );
        const row =
          "flex flex-col gap-1 rounded-[0.875rem] px-4 py-3 sm:flex-row sm:items-center sm:gap-4";
        return (
          <li key={set.id}>
            {ready ? (
              <Link
                href={href}
                className={cn(row, "border border-border bg-card hover:border-primary/50")}
              >
                {body}
              </Link>
            ) : (
              <div className={cn(row, "border-[1.5px] border-dashed border-locked")}>{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
