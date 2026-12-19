"use server";

import { getModuleProgress, type ModuleProgress } from "@/server/services/assessments";
import { toActionError } from "./result";
import type { ActionState } from "@/lib/action-state";

/**
 * Read-only module progress for client polling (readiness checklist, assessment gate, retake
 * status). Contains evidence and reasons, never quiz answers.
 */
export async function getModuleProgressAction(
  moduleId: string,
): Promise<
  { status: "success"; progress: ModuleProgress } | Extract<ActionState, { status: "error" }>
> {
  try {
    return { status: "success", progress: await getModuleProgress(moduleId) };
  } catch (error) {
    return toActionError(error) as Extract<ActionState, { status: "error" }>;
  }
}
