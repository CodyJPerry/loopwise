import { ZodError } from "zod";
import type { ActionState } from "@/lib/action-state";
import { NOT_IMPLEMENTED, ServiceError } from "@/server/errors";

const GENERIC_FAILURE = "Something went wrong on our side. The server log has the details.";
const NOT_READY = "This part of the app is not built yet. It will work once ingestion lands.";

/** Turns any thrown value into a message the learner can act on, never a stack trace. */
export function toActionError(error: unknown): ActionState {
  if (error instanceof ZodError) {
    const fieldErrors: Partial<Record<string, string>> = {};
    for (const issue of error.issues) {
      const field = String(issue.path[0] ?? "form");
      fieldErrors[field] ??= issue.message;
    }
    return { status: "error", message: "Check the highlighted fields.", fieldErrors };
  }
  if (error instanceof ServiceError) return { status: "error", message: error.message };
  if (error instanceof Error && error.message === NOT_IMPLEMENTED) {
    return { status: "error", message: NOT_READY };
  }
  console.error(error);
  return { status: "error", message: GENERIC_FAILURE };
}

/** Reads a text field from FormData; missing or non-text values become undefined. */
export function textField(formData: FormData, name: string): string | undefined {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
}
