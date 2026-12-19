"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import type { RichAttemptResult } from "@/lib/quiz";
import { richResult, topicCodeLang } from "@/server/highlight";
import { getTopicIdForModule } from "@/server/services/module-progress";
import { submitAttempt, type AttemptResponse, type AttemptResult } from "@/server/services/attempts";
import { getTopic } from "@/server/services/topics";
import { toActionError } from "./result";

export type SubmitAttemptState =
  { status: "success"; result: RichAttemptResult } | Extract<ActionState, { status: "error" }>;

/**
 * Grades one answer. `response` is `{ text }` for written kinds or `{ optionIndex }` for multiple
 * choice or `{ code, explanation }` for a code challenge. Returns the graded result (with the answer and rubric revealed) or an error message.
 */
export async function submitAttemptAction(
  _clientTopicId: string,
  moduleId: string,
  activityId: string,
  response: AttemptResponse,
): Promise<SubmitAttemptState> {
  let result: AttemptResult;
  let topicId: string;
  try {
    topicId = await getTopicIdForModule(moduleId);
    result = await submitAttempt(activityId, response);
  } catch (error) {
    return toActionError(error) as Extract<ActionState, { status: "error" }>;
  }
  // Mastery changed: the topic page's mastery list must refresh.
  revalidatePath(`/topics/${topicId}`);
  revalidatePath(`/topics/${topicId}/modules/${moduleId}/quiz`);
  // Feedback and the revealed answer are highlighted here, so Shiki stays on the server.
  const fallbackLang = topicCodeLang(await getTopic(topicId));
  return { status: "success", result: { ...result, rich: richResult(result, { fallbackLang }) } };
}
