import type { ActionState } from "@/lib/action-state";
import { cn } from "@/lib/utils";

/** Announces the outcome of a form submit. Errors are assertive, confirmations polite. */
export function FormMessage({ state, className }: { state: ActionState; className?: string }) {
  const isError = state.status === "error";
  const message = state.status === "idle" ? undefined : state.message;
  return (
    <p
      role={isError ? "alert" : "status"}
      className={cn(
        "min-h-6 text-sm font-medium",
        isError ? "text-destructive" : "text-status-ready",
        className,
      )}
    >
      {message}
    </p>
  );
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    // role="alert" announces the message when it appears or changes; an unchanged re-render
    // leaves the DOM alone, so it is not read again.
    <p id={id} role="alert" className="mt-1.5 text-sm text-destructive">
      {message}
    </p>
  );
}

export function fieldError(state: ActionState, field: string): string | undefined {
  return state.status === "error" ? state.fieldErrors?.[field] : undefined;
}
