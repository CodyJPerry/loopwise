import { cn } from "@/lib/utils";
import type { ModuleState } from "@/server/progress/rules";

const STATE: Record<ModuleState, { label: string; tone: string; mark: string }> = {
  locked: { label: "Locked", tone: "text-muted-foreground border-border", mark: "○" },
  open: { label: "Open", tone: "text-status-busy border-status-busy/40", mark: "●" },
  mastered: { label: "Mastered", tone: "text-status-ready border-status-ready/40", mark: "✓" },
};

/** The pencilled state mark used on the learning path and the module page. */
export function ModuleStateBadge({ state }: { state: ModuleState }) {
  const { label, tone, mark } = STATE[state];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[0.68rem] tracking-wide uppercase",
        tone,
      )}
    >
      <span aria-hidden>{mark}</span>
      {label}
    </span>
  );
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * "Locked: pass the "X" assessment first." with any further reasons (usually prerequisite
 * concepts) tucked into an expandable list, so the path stays readable but nothing is hidden.
 */
export function LockReasons({ reasons }: { reasons: string[] }) {
  if (reasons.length === 0) return <p className="mt-2 text-sm italic">Locked.</p>;
  const [first, ...rest] = reasons;
  return (
    <div className="mt-2 text-sm">
      <p className="italic">Locked: {lowerFirst(first!)}.</p>
      {rest.length > 0 ? (
        <details className="group mt-1">
          <summary className="cursor-pointer list-none hover:text-foreground [&::-webkit-details-marker]:hidden">
            <span
              aria-hidden
              className="mr-1.5 inline-block transition-transform group-open:rotate-90"
            >
              ›
            </span>
            Also needed ({rest.length})
          </summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-8 marker:text-margin">
            {rest.map((reason) => (
              <li key={reason}>{reason}.</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
