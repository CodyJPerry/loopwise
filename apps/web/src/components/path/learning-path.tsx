import Link from "next/link";
import { Check, Lock } from "lucide-react";
import { StatusPill } from "@/components/coach/status-pill";
import { formatDate, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LearningPathView } from "@/server/services/generation";

function shortReason(reasons: string[]): string {
  if (reasons.length === 0) return "Locked";
  const [first, ...rest] = reasons;
  return `${first}${rest.length ? ` (+${rest.length} more)` : ""}`;
}

/** Readiness of the current module, shown on its row ("0 of 3 ready"). */
export type CurrentReadiness = { ready: number; total: number };

/**
 * The path as a vertical list of cards, one per module. The current module is outlined in teal
 * with a solid disc; other open and mastered modules link to their page; locked modules are a
 * dashed card with a padlock and the first reason they are closed.
 */
export function LearningPath({
  path,
  currentId,
  currentReadiness,
}: {
  path: LearningPathView;
  currentId?: string;
  currentReadiness?: CurrentReadiness | null;
}) {
  return (
    <ol className="flex flex-col gap-2">
      {path.modules.map((mod) => {
        const locked = mod.state === "locked";
        const mastered = mod.state === "mastered";
        const current = mod.id === currentId;
        const href = `/topics/${path.topicId}/modules/${mod.id}`;

        const disc = (
          <span
            aria-hidden
            className={cn(
              "flex size-[1.875rem] shrink-0 items-center justify-center rounded-full text-[0.8125rem] font-bold tabular-nums",
              current && "bg-primary text-primary-foreground",
              mastered && "bg-teal-soft text-primary",
              !current && !mastered && "border-[1.5px] border-locked font-semibold",
            )}
          >
            {mastered ? <Check className="size-4" strokeWidth={2.5} /> : mod.position}
          </span>
        );

        const detail = locked
          ? shortReason(mod.reasons)
          : mod.masteredAt
            ? `${plural(mod.concepts.length, "concept")}, mastered ${formatDate(mod.masteredAt)}`
            : `${plural(mod.concepts.length, "concept")}. ${mod.goal}`;

        const body = (
          <>
            {disc}
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "block text-[0.9375rem] leading-snug",
                  locked ? "font-medium" : "font-semibold",
                )}
              >
                <span className="sr-only">Module {mod.position}: </span>
                {mod.title}
              </span>
              <span
                className={cn(
                  "mt-0.5 block text-[0.8125rem] leading-snug",
                  locked ? "text-ink-muted" : "line-clamp-1 text-muted-foreground",
                )}
              >
                {detail}
              </span>
            </span>
            {current ? (
              <span className="shrink-0 text-right text-[0.8125rem] font-semibold text-primary">
                <span className="sr-only">, you are here, </span>
                {currentReadiness
                  ? `${currentReadiness.ready} of ${currentReadiness.total} ready`
                  : "You are here"}
              </span>
            ) : locked ? (
              <>
                <span className="sr-only">, locked</span>
                <Lock aria-hidden className="size-4 shrink-0 text-ink-muted" />
              </>
            ) : (
              <StatusPill status={mastered ? "mastered" : "open"} />
            )}
          </>
        );

        return (
          <li key={mod.id} aria-current={current ? "step" : undefined}>
            {locked ? (
              <div className="flex items-center gap-3.5 rounded-[0.875rem] border-[1.5px] border-dashed border-locked px-4 py-2.5 text-ink-muted">
                {body}
              </div>
            ) : (
              <Link
                href={href}
                className={cn(
                  "flex items-center gap-3.5 rounded-[0.875rem] bg-card px-4 py-3 text-foreground transition-colors motion-reduce:transition-none",
                  current
                    ? "border-[1.5px] border-primary"
                    : "border border-border hover:border-primary/50",
                )}
              >
                {body}
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );
}
