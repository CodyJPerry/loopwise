"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { ensureLessons, markLessonRead, retryLessons } from "@/server/services/lessons";
import { getTopicIdForModule } from "@/server/services/module-progress";
import { textField, toActionError } from "./result";

// A locked module is refused by the service with ServiceError "conflict" and a plain message
// ("This module is locked. Pass ... first."); toActionError passes ServiceError messages through
// as an inline error, so a locked module never crashes the page.

// Thin callers of services/lessons.ts. redirect() throws, so it is called outside the try blocks.

const moduleHref = (topicId: string, moduleId: string) => `/topics/${topicId}/modules/${moduleId}`;

function refresh(topicId: string, moduleId: string) {
  revalidatePath(moduleHref(topicId, moduleId), "layout");
  revalidatePath(`/topics/${topicId}`);
  revalidatePath("/");
}

/**
 * "Mark as read and continue": records the read (idempotent), then opens the next lesson, or the
 * module page's Lessons section after the last one. Hidden fields: `lessonId`, `moduleId`.
 */
export async function markLessonReadAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const lessonId = textField(formData, "lessonId") ?? "";
  const moduleId = textField(formData, "moduleId") ?? "";
  let topicId: string;
  let next: number | null;
  try {
    topicId = await getTopicIdForModule(moduleId);
    ({ next } = await markLessonRead(lessonId));
  } catch (error) {
    return toActionError(error);
  }
  refresh(topicId, moduleId);
  redirect(
    next === null
      ? `${moduleHref(topicId, moduleId)}#lessons`
      : `${moduleHref(topicId, moduleId)}/lessons/${next}`,
  );
}

/** Queues the module's lessons on first view (idempotent server-side). */
export async function ensureLessonsAction(moduleId: string): Promise<ActionState> {
  let topicId: string;
  try {
    topicId = await getTopicIdForModule(moduleId);
    await ensureLessons(moduleId);
  } catch (error) {
    return toActionError(error);
  }
  refresh(topicId, moduleId);
  return { status: "success", message: "Writing the lessons." };
}

/** "Try again" after the lessons could not be written. */
export async function retryLessonsAction(moduleId: string): Promise<ActionState> {
  let topicId: string;
  try {
    topicId = await getTopicIdForModule(moduleId);
    await retryLessons(moduleId);
  } catch (error) {
    return toActionError(error);
  }
  refresh(topicId, moduleId);
  return { status: "success", message: "Writing the lessons again." };
}
