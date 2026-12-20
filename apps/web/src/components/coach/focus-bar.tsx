import Link from "next/link";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export type SegmentState = "done" | "current" | "todo";

type FocusBarProps = {
  /** Where Exit goes: the module page, or Today for a review session. */
  exit: { href: string; label: string };
  /**
   * One entry per question, in order. Leave out (or pass none) for exit-only mode: waiting,
   * error and outcome screens, where there is nothing to count.
   */
  segments?: SegmentState[];
  /** The position shown on the right, 1-based ("3 of 6"). Defaults to the current segment. */
  position?: number;
  className?: string;
};

const SEGMENT: Record<SegmentState, string> = {
  done: "bg-primary",
  current: "bg-teal-mid",
  todo: "bg-border",
};

/**
 * Focus mode's only furniture: an Exit link and a segmented progress bar. Sticky, so it stays in
 * reach on a long question. Without segments it is Exit alone, in the same place.
 */
export function FocusBar({ exit, segments = [], position, className }: FocusBarProps) {
  const total = segments.length;
  const counting = total > 0;
  const done = segments.filter((s) => s === "done").length;
  const current = segments.indexOf("current");
  const shown = position ?? (current === -1 ? done : current + 1);
  return (
    <div
      className={cn(
        "sticky top-0 z-20 -mx-5 flex items-center gap-4 bg-background/95 px-5 py-4 backdrop-blur-sm sm:-mx-8 sm:gap-5 sm:px-8 lg:-mx-16 lg:px-16",
        className,
      )}
    >
      <Link
        href={exit.href}
        className="flex shrink-0 items-center gap-1.5 rounded-full py-1 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <X aria-hidden className="size-4" />
        {exit.label}
      </Link>
      {counting ? (
        <>
          <div
            role="progressbar"
            aria-label="Progress"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-valuetext={`${done} of ${total} done`}
            className="flex min-w-0 flex-1 gap-1.5"
          >
            {segments.map((state, i) => (
              <span
                key={i}
                className={cn(
                  "h-2 flex-1 rounded-full transition-colors motion-reduce:transition-none",
                  SEGMENT[state],
                )}
              />
            ))}
          </div>
          <p className="shrink-0 text-sm font-semibold text-muted-foreground tabular-nums">
            {Math.max(1, Math.min(shown, total))} of {total}
          </p>
        </>
      ) : null}
    </div>
  );
}
