"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import type { RichAttemptResult } from "@/lib/quiz";
import { richResult, topicCodeLang } from "@/server/highlight";
import { getTopicIdForModule } from "@/server/services/module-progress";
import {
  completeReviewSession,
  requestRefresherSet,
  requestReviewSet,
  startReviewSession,
  submitReviewAnswer,
  type ReviewSummary,
} from "@/server/services/review";
import { getTopic } from "@/server/services/topics";
import { toActionError } from "./result";

type ErrorState = Extract<ActionState, { status: "error" }>;

export type StartReviewState =
  { status: "success"; sessionId: string; resumed: boolean } | ErrorState;

export type AnswerReviewState =
  | {
      status: "success";
      result: RichAttemptResult;
      answered: number;
      total: number;
      /** The last answer closed the session; `summary` is set. */
      completed: boolean;
      summary: ReviewSummary | null;
    }
  | ErrorState;

export type CompleteReviewState = { status: "success"; summary: ReviewSummary } | ErrorState;

/** Pages whose due counts, debt or mastery change with a review answer. */
function revalidateReviewSurfaces(topicId?: string): void {
  revalidatePath("/");
  revalidatePath("/review");
  if (topicId) revalidatePath(`/topics/${topicId}`);
}

/** Starts a review session (or returns the open one). `topicId` scopes it to one topic. */
export async function startReviewAction(topicId?: string): Promise<StartReviewState> {
  try {
    const { sessionId, resumed } = await startReviewSession({ topicId });
    revalidateReviewSurfaces(topicId);
    return { status: "success", sessionId, resumed };
  } catch (error) {
    return toActionError(error) as ErrorState;
  }
}

/**
 * Grades one review answer. `response` is `{ text }`, `{ optionIndex }`, `{ output }` or
 * `{ code, explanation }`, as for practice. Each item is answered once.
 */
export async function answerReviewItemAction(
  sessionId: string,
  itemId: string,
  response: unknown,
): Promise<AnswerReviewState> {
  try {
    const answer = await submitReviewAnswer(sessionId, itemId, response);
    revalidateReviewSurfaces(answer.topicId);
    const fallbackLang = topicCodeLang(await getTopic(answer.topicId));
    return {
      status: "success",
      result: { ...answer.result, rich: richResult(answer.result, { fallbackLang }) },
      answered: answer.answered,
      total: answer.total,
      completed: answer.completed,
      summary: answer.summary,
    };
  } catch (error) {
    return toActionError(error) as ErrorState;
  }
}

/** Ends a session early and returns its summary. */
export async function completeReviewAction(sessionId: string): Promise<CompleteReviewState> {
  try {
    const summary = await completeReviewSession(sessionId);
    revalidateReviewSurfaces();
    return { status: "success", summary };
  } catch (error) {
    return toActionError(error) as ErrorState;
  }
}

/** Queues refresher practice for a module's needs-work concepts. One Claude call, on request. */
export async function requestRefresherAction(moduleId: string): Promise<ActionState> {
  let topicId: string;
  try {
    topicId = await getTopicIdForModule(moduleId);
    await requestRefresherSet(moduleId);
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath(`/topics/${topicId}/modules/${moduleId}`);
  return { status: "success", message: "Writing refresher practice. This takes about a minute." };
}

/** Queues new review questions for concepts whose saved questions ran out. On request only. */
export async function requestReviewQuestionsAction(conceptIds: string[]): Promise<ActionState> {
  try {
    const { practiceSetIds } = await requestReviewSet(conceptIds);
    revalidateReviewSurfaces();
    return {
      status: "success",
      message:
        practiceSetIds.length === 1
          ? "Writing new review questions. This takes about a minute."
          : `Writing new review questions in ${practiceSetIds.length} sets. This takes a few minutes.`,
    };
  } catch (error) {
    return toActionError(error);
  }
}
