import { Check, CircleDot, Lock, RotateCcw, Sprout } from "lucide-react";
import { cn } from "@/lib/utils";

export type Status = "open" | "locked" | "mastered" | "needs-work" | "not-yet";

const STYLE: Record<Status, { label: string; icon: typeof Check; className: string }> = {
  open: { label: "Open", icon: CircleDot, className: "bg-teal-soft text-teal-ink" },
  locked: {
    label: "Locked",
    icon: Lock,
    className: "border border-dashed border-locked text-ink-muted",
  },
  mastered: { label: "Mastered", icon: Check, className: "bg-primary text-primary-foreground" },
  "needs-work": {
    label: "Needs work",
    icon: RotateCcw,
    className: "bg-status-action/10 text-status-action",
  },
  // Not Yet is a stage, not a verdict: amber, never red.
  "not-yet": { label: "Not Yet", icon: Sprout, className: "bg-status-busy/10 text-status-busy" },
};

/** A status in words with an icon, so it never depends on colour alone. */
export function StatusPill({
  status,
  label,
  className,
}: {
  status: Status;
  /** Overrides the default word, for example "Opens in 3 h". */
  label?: string;
  className?: string;
}) {
  const { label: fallback, icon: Icon, className: tone } = STYLE[status];
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap",
        tone,
        className,
      )}
    >
      <Icon aria-hidden className="size-3" />
      {label ?? fallback}
    </span>
  );
}
