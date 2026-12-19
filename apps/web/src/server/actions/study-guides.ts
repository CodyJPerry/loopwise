"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import { getTopicIdForModule } from "@/server/services/module-progress";
import { ensureStudyGuide } from "@/server/services/study-guides";
import { toActionError } from "./result";

/**
 * Queues the module's study guide if it is missing or failed (safe on every module page view;
 * also the "Try again" button after a failure). Refused for locked modules.
 */
export async function ensureStudyGuideAction(
  _clientTopicId: string,
  moduleId: string,
): Promise<ActionState> {
  let status: string;
  let topicId: string;
  try {
    topicId = await getTopicIdForModule(moduleId);
    ({ status } = await ensureStudyGuide(moduleId));
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath(`/topics/${topicId}/modules/${moduleId}`);
  return {
    status: "success",
    message: status === "ready" ? "The study guide is ready." : "Writing the study guide.",
  };
}
