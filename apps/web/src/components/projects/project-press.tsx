"use client";

import { useActionState, type ReactNode } from "react";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { IDLE, type ActionState } from "@/lib/action-state";
import { submitKeepingValues } from "@/lib/submit-keeping-values";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

/**
 * One owner press (Get the project brief, Try again, Regenerate brief): a form with hidden ids,
 * a button and the action's message. Every press here starts a Claude call, so nothing calls
 * these on render.
 */
export function ProjectPress({
  action,
  fields,
  label,
  pendingLabel,
  variant = "default",
  icon,
}: {
  action: Action;
  fields: Record<string, string>;
  label: string;
  pendingLabel: string;
  variant?: "default" | "outline" | "ghost";
  icon?: ReactNode;
}) {
  const [state, dispatch, pending] = useActionState(action, IDLE);
  return (
    <form onSubmit={submitKeepingValues(dispatch)} className="space-y-2">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" size="lg" variant={variant} disabled={pending}>
        {icon}
        {pending ? pendingLabel : label}
      </Button>
      {state.status === "error" ? <FormMessage state={state} /> : null}
    </form>
  );
}
