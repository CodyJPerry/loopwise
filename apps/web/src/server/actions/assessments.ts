"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import {
  answerAssessmentItem,
  requestPracticeSet,
  startAssessment,
  submitAssessment,
} from "@/server/services/assessments";
import { getTopicIdForModule } from "@/server/services/module-progress";
import { toActionError } from "./result";

const moduleUrl = (topicId: string, moduleId: string) => `/topics/${topicId}/modules/${moduleId}`;

/** Starts an assessment, then sends the learner to its page (which waits while it is written). */
export async function startAssessmentAction(
  _clientTopicId: string,
  moduleId: string,
): Promise<ActionState> {
  // The topic id comes from the module on the server; the client-supplied one is ignored.
  let assessmentId: string;
  let topicId: string;
  try {
    topicId = await getTopicIdForModule(moduleId);
    ({ assessmentId } = await startAssessment(moduleId));
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath(moduleUrl(topicId, moduleId));
  redirect(`${moduleUrl(topicId, moduleId)}/assessment/${assessmentId}`);
}

/** Saved state carries only progress counts. It never includes a score or feedback. */
export type SavedState = { status: "success"; message: string; answered: number; total: number };

/** Saves and grades one answer server-side. The client learns only that it was saved. */
export async function answerAssessmentItemAction(
  assessmentId: string,
  activityId: string,
  response: unknown,
): Promise<ActionState | SavedState> {
  try {
    const { answered, total } = await answerAssessmentItem(assessmentId, activityId, response);
    return { status: "success", message: "Saved", answered, total };
  } catch (error) {
    return toActionError(error);
  }
}

/** Scores the assessment. Afterwards the page shows Passed or Not Yet with the full review. */
export async function submitAssessmentAction(
  _clientTopicId: string,
  moduleId: string,
  assessmentId: string,
): Promise<ActionState> {
  let outcome: string | undefined;
  let topicId: string;
  try {
    topicId = await getTopicIdForModule(moduleId);
    const view = await submitAssessment(assessmentId);
    outcome = view.outcome?.outcome;
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath(`/topics/${topicId}`);
  revalidatePath(moduleUrl(topicId, moduleId));
  return {
    status: "success",
    message:
      outcome === "passed"
        ? "Passed. The next module is open."
        : "Not Yet. Your prescription is ready.",
  };
}

/** Queues targeted practice for concepts that are not mastered yet (or the given concepts). */
export async function requestPracticeSetAction(
  _clientTopicId: string,
  moduleId: string,
  conceptIds?: string[],
): Promise<ActionState> {
  let topicId: string;
  try {
    topicId = await getTopicIdForModule(moduleId);
    await requestPracticeSet(moduleId, conceptIds);
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath(moduleUrl(topicId, moduleId));
  return { status: "success", message: "Writing a new practice set. This takes about a minute." };
}
