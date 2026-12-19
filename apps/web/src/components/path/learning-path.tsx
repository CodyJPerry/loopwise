import Link from "next/link";
import { Check, Circle, Lock } from "lucide-react";
import { formatDate, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LearningPathView } from "@/server/services/generation";

const STATE_LABEL = { locked: "Locked", open: "Open", mastered: "Mastered" } as const;

function shortReason(reasons: string[]): string {
  if (reasons.length === 0) return "Locked";
  const [first, ...rest] = reasons;
  return `${first}${rest.length ? ` (+${rest.length} more)` : ""}`;
}

/**
 * The path as a compact contents list: one row per module. Open and mastered rows link to the
 * module page; locked rows are muted plain text with their first reason. The current module is
 * marked "You are here".
 */
export function LearningPath({ path, currentId }: { path: LearningPathView; currentId?: string }) {
  return (
    <ol className="border-y border-border">
      {path.modules.map((mod) => {
        const locked = mod.state === "locked";
        const current = mod.id === currentId;
        const href = `/topics/${path.topicId}/modules/${mod.id}`;
        const Icon = locked ? Lock : mod.state === "mastered" ? Check : Circle;
        return (
          <li
            key={mod.id}
            aria-current={current ? "step" : undefined}
            className={cn(
              "relative border-b border-border last:border-b-0",
              current && "bg-card/80",
            )}
          >
            <span
              className={cn("marginalia top-3.5", current ? "text-margin" : locked && "opacity-50")}
              aria-hidden
            >
              M{mod.position}
            </span>
            {current ? (
              <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-margin" />
            ) : null}
            <div className="flex items-start gap-3 px-3 py-3">
              <Icon
                aria-hidden
                strokeWidth={locked ? 1.75 : 2.25}
                className={cn(
                  "mt-1.5 size-3.5 shrink-0",
                  locked && "text-muted-foreground/70",
                  mod.state === "open" &&
                    (current ? "fill-foreground text-foreground" : "text-foreground/60"),
                  mod.state === "mastered" && "text-status-ready",
                )}
              />
              <div className="min-w-0 flex-1">
                <h3
                  className={cn(
                    "font-display text-lg leading-snug",
                    locked && "text-muted-foreground",
                  )}
                >
                  <span className="sr-only">Module {mod.position}: </span>
                  {locked ? (
                    mod.title
                  ) : (
                    <Link
                      href={href}
                      className="decoration-margin/70 decoration-1 underline-offset-4 hover:underline"
                    >
                      {mod.title}
                    </Link>
                  )}
                  {current ? (
                    <span className="block font-mono text-[0.65rem] tracking-[0.12em] text-margin uppercase sm:ml-2.5 sm:inline sm:align-middle">
                      You are here
                    </span>
                  ) : null}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {locked ? (
                    <span className="italic">{shortReason(mod.reasons)}</span>
                  ) : mod.masteredAt ? (
                    <>
                      {plural(mod.concepts.length, "concept")} · mastered{" "}
                      {formatDate(mod.masteredAt)}
                    </>
                  ) : (
                    <>
                      {plural(mod.concepts.length, "concept")} · {mod.goal}
                    </>
                  )}
                </p>
              </div>
              <span
                className={cn(
                  "mt-1 shrink-0 font-mono text-[0.68rem] tracking-wide uppercase",
                  locked
                    ? "text-muted-foreground/70"
                    : mod.state === "mastered"
                      ? "text-status-ready"
                      : "text-foreground/70",
                )}
              >
                <span className="sr-only">, </span>
                {STATE_LABEL[mod.state]}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
