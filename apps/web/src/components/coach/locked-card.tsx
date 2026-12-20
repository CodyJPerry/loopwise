import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";

type LockedCardProps = {
  title: string;
  /** Why it is locked and what opens it, in words. */
  reason: React.ReactNode;
  /** Defaults to a padlock; pass another icon for "later" items. */
  icon?: React.ReactNode;
  /** Optional trailing content, such as a countdown. */
  children?: React.ReactNode;
  className?: string;
};

/** A dashed outline for anything locked or later, always with the reason it is closed. */
export function LockedCard({ title, reason, icon, children, className }: LockedCardProps) {
  return (
    <div
      className={cn(
        "flex items-start gap-4 rounded-xl border-[1.5px] border-dashed border-locked px-5 py-4",
        className,
      )}
    >
      <span aria-hidden className="mt-0.5 shrink-0 text-muted-foreground">
        {icon ?? <Lock className="size-5" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[0.9375rem] font-bold">
          {title}
          <span className="sr-only">, locked</span>
        </p>
        <div className="text-sm text-muted-foreground">{reason}</div>
      </div>
      {children}
    </div>
  );
}
