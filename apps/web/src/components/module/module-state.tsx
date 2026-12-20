import { StatusPill } from "@/components/coach/status-pill";
import type { ModuleState } from "@/server/progress/rules";

/** A module's state as a Coach status pill (word plus icon). */
export function ModuleStateBadge({ state }: { state: ModuleState }) {
  return <StatusPill status={state} />;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * "Locked: pass the "X" assessment first." with any further reasons (usually prerequisite
 * concepts) tucked into an expandable list, so the path stays readable but nothing is hidden.
 */
export function LockReasons({ reasons }: { reasons: string[] }) {
  if (reasons.length === 0) return <p className="mt-2 text-sm">Locked.</p>;
  const [first, ...rest] = reasons;
  return (
    <div className="mt-2 text-sm">
      <p>Locked: {lowerFirst(first!)}.</p>
      {rest.length > 0 ? (
        <details className="group mt-1">
          <summary className="cursor-pointer list-none font-semibold hover:text-foreground [&::-webkit-details-marker]:hidden">
            <span
              aria-hidden
              className="mr-1.5 inline-block transition-transform group-open:rotate-90 motion-reduce:transition-none"
            >
              ›
            </span>
            Also needed ({rest.length})
          </summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-8 marker:text-locked">
            {rest.map((reason) => (
              <li key={reason}>{reason}.</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
