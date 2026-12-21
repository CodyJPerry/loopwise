import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type StepEmphasis = "primary" | "secondary" | "later";

type StepCardProps = {
  /** 1-based position in the ordered list; shown in the disc. */
  index: number;
  /** Plain text or inline nodes (model-written titles go through InlineMarkdown). */
  title: React.ReactNode;
  detail?: React.ReactNode;
  /**
   * primary: the first thing to do (solid disc, solid button). secondary: next after it (soft
   * disc, outlined button). later: not doable yet (dashed card, no button).
   */
  emphasis?: StepEmphasis;
  /** The one action. A link here, or `actionSlot` for a client button (Start review). */
  action?: { href: string; label: string };
  actionSlot?: React.ReactNode;
  /** compact: a smaller disc, title and button, for a queue under a larger lead card. */
  size?: "default" | "compact";
  /** Right-aligned quiet text such as "About 5 min"; hidden on later steps. */
  aside?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
};

const DISC: Record<StepEmphasis, string> = {
  primary: "bg-primary text-primary-foreground",
  secondary: "bg-teal-soft text-primary",
  later: "border-[1.5px] border-locked text-muted-foreground",
};

/** One numbered step with at most one button: the Today plan and any "do this next" list. */
export function StepCard({
  index,
  title,
  detail,
  emphasis = "primary",
  action,
  actionSlot,
  size = "default",
  aside,
  className,
  style,
}: StepCardProps) {
  const later = emphasis === "later";
  const compact = size === "compact";
  return (
    <li
      style={style}
      className={cn(
        "flex flex-col rounded-xl sm:flex-row sm:items-center",
        compact
          ? "gap-3 px-4 py-3.5 sm:gap-4 sm:px-[1.125rem]"
          : "gap-4 px-5 py-5 sm:gap-5 sm:px-[1.375rem]",
        later
          ? "border-[1.5px] border-dashed border-locked"
          : "border border-border bg-card shadow-[0_1px_2px_rgb(23_32_30/0.04)]",
        className,
      )}
    >
      <div className={cn("flex min-w-0 flex-1 items-center", compact ? "gap-3.5" : "gap-4 sm:gap-5")}>
        <span
          aria-hidden
          className={cn(
            "flex shrink-0 items-center justify-center rounded-full font-bold tabular-nums",
            compact ? "size-8 text-sm" : "size-11",
            DISC[emphasis],
          )}
        >
          {index}
        </span>
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "leading-snug text-balance",
              later
                ? cn("font-semibold text-foreground/85", compact ? "text-base" : "text-[1.0625rem]")
                : compact
                  ? "text-base font-bold tracking-[-0.01em]"
                  : "text-[1.1875rem] font-bold tracking-[-0.01em]",
            )}
          >
            <span className="sr-only">Step {index}: </span>
            {title}
          </p>
          {detail ? (
            <div className={cn("mt-1 text-sm", later ? "text-ink-muted" : "text-muted-foreground")}>
              {detail}
            </div>
          ) : null}
        </div>
      </div>
      {aside && !later ? (
        <span
          className={cn(
            "shrink-0 text-sm text-muted-foreground tabular-nums sm:text-right",
            compact ? "pl-[2.875rem] sm:pl-0" : "pl-15 sm:pl-0",
          )}
        >
          {aside}
        </span>
      ) : null}
      {later ? null : actionSlot ? (
        <div className={cn("shrink-0 sm:pl-0", compact ? "pl-[2.875rem]" : "pl-15")}>
          {actionSlot}
        </div>
      ) : action ? (
        <Link
          href={action.href}
          className={cn(
            buttonVariants({
              size: compact ? "default" : "lg",
              variant: emphasis === "primary" ? "default" : "outline",
            }),
            "shrink-0 self-start sm:self-auto",
            compact ? "ml-[2.875rem] sm:ml-0" : "ml-15 sm:ml-0",
          )}
        >
          {action.label}
        </Link>
      ) : null}
    </li>
  );
}
