"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import { generateModuleQuiz, startGeneration } from "@/server/services/generation";
import { toActionError } from "./result";

/** Starts concept map + learning path generation for the topic. */
export async function startGenerationAction(topicId: string): Promise<ActionState> {
  try {
    await startGeneration(topicId);
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath(`/topics/${topicId}`);
  return { status: "success", message: "Generating the concept map. This takes a minute or two." };
}

/**
 * Queues the module's quiz if it does not exist yet (safe to call every time the module opens).
 * Pass `regenerate: true` to replace a quiz that has no answers yet.
 */
export async function generateModuleQuizAction(
  topicId: string,
  moduleId: string,
  options: { regenerate?: boolean } = {},
): Promise<ActionState> {
  let status: string;
  try {
    ({ status } = await generateModuleQuiz(moduleId, { regenerate: options.regenerate === true }));
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath(`/topics/${topicId}`);
  return {
    status: "success",
    message:
      status === "ready" ? "The quiz is ready." : "Writing the quiz. This takes about a minute.",
  };
}
