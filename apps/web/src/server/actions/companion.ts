"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import type { ProgramDepth } from "@/lib/course-state";
import {
  setLessonWatched,
  setSectionWatched,
  startCompanionFromUrl,
} from "@/server/services/companion";
import { textField, toActionError } from "./result";

// Every action is (prev, formData), like server/actions/programs.ts.
//
// startCompanionFromUrlAction: fields `url`, `depth` ("overview" | "working" | "deep"), optional
//   `subject`. Redirects to /programs/<id> on success, returns ActionState on error.
// setLessonWatchedAction: hidden fields `lessonId` and `watched` ("true" | "false").
// setSectionWatchedAction: hidden fields `courseId` and `watched` ("true" | "false").
//   Both return { status: "success" } and revalidate the program page, Learn and Today.

function refresh(programId: string) {
  revalidatePath(`/programs/${programId}`);
  revalidatePath("/learn");
  revalidatePath("/");
}

export async function startCompanionFromUrlAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let programId: string;
  try {
    ({ programId } = await startCompanionFromUrl({
      url: textField(formData, "url") ?? "",
      depth: (textField(formData, "depth") || undefined) as ProgramDepth | undefined,
      subject: textField(formData, "subject") || undefined,
    }));
  } catch (error) {
    return toActionError(error);
  }
  refresh(programId);
  redirect(`/programs/${programId}`);
}

export async function setLessonWatchedAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    const { programId } = await setLessonWatched(
      textField(formData, "lessonId") ?? "",
      textField(formData, "watched") === "true",
    );
    refresh(programId);
  } catch (error) {
    return toActionError(error);
  }
  return { status: "success" };
}

export async function setSectionWatchedAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    const { programId } = await setSectionWatched(
      textField(formData, "courseId") ?? "",
      textField(formData, "watched") === "true",
    );
    refresh(programId);
  } catch (error) {
    return toActionError(error);
  }
  return { status: "success" };
}
