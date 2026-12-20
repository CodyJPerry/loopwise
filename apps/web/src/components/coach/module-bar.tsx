import { cn } from "@/lib/utils";

type ModuleBarProps = {
  moduleCount: number;
  masteredCount: number;
  /** 1-based position of the module in progress; null when every module is mastered. */
  currentPosition: number | null;
  className?: string;
};

/**
 * One segment per module of a learning path: solid teal for mastered, mid teal for the module in
 * progress, grey for the rest. Modules unlock in order, so the mastered ones are the first few.
 */
export function ModuleBar({
  moduleCount,
  masteredCount,
  currentPosition,
  className,
}: ModuleBarProps) {
  if (moduleCount <= 0) return null;
  const label = `${masteredCount} of ${moduleCount} modules mastered`;
  return (
    <div role="img" aria-label={label} className={cn("flex gap-1", className)}>
      {Array.from({ length: moduleCount }, (_, i) => {
        const position = i + 1;
        const tone =
          position <= masteredCount
            ? "bg-primary"
            : position === currentPosition
              ? "bg-teal-mid"
              : "bg-border";
        return <span key={position} className={cn("h-2 flex-1 rounded-full", tone)} />;
      })}
    </div>
  );
}
