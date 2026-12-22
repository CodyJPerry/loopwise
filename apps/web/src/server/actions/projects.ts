"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import {
  ProjectFieldError,
  markReviewViewed,
  regenerateProjectBrief,
  requestProjectBrief,
  retryProjectBrief,
  retrySubmission,
  submitProject,
} from "@/server/services/projects";
import { textField, toActionError } from "./result";

// Every action is (prev, formData). Ids travel as hidden fields (`courseId`, `submissionId`).
// Each press that makes a Claude call (the brief, a regenerate, a submit and the Try again
// buttons) is owner-pressed; nothing here runs on render. `markReviewViewedAction` makes no call.

/** A field-level submit error shows under its field; anything else is a form-level message. */
function toProjectError(error: unknown): ActionState {
  if (error instanceof ProjectFieldError && error.field) {
    return {
      status: "error",
      message: "Check the highlighted fields.",
      fieldErrors: { [error.field]: error.message },
    };
  }
  return toActionError(error);
}

function refresh() {
  revalidatePath("/programs/[id]/courses/[courseId]/project", "page");
  revalidatePath("/programs/[id]", "page");
  revalidatePath("/topics/[id]", "page");
  revalidatePath("/learn");
  revalidatePath("/");
}

const courseId = (formData: FormData) => textField(formData, "courseId") ?? "";

export async function requestProjectBriefAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requestProjectBrief(courseId(formData));
    refresh();
    return { status: "success" };
  } catch (error) {
    return toProjectError(error);
  }
}

export async function retryProjectBriefAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await retryProjectBrief(courseId(formData));
    refresh();
    return { status: "success" };
  } catch (error) {
    return toProjectError(error);
  }
}

export async function regenerateProjectBriefAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await regenerateProjectBrief(courseId(formData));
    refresh();
    return { status: "success" };
  } catch (error) {
    return toProjectError(error);
  }
}

export async function submitProjectAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await submitProject(courseId(formData), {
      repoUrl: textField(formData, "repoUrl") ?? "",
      branch: textField(formData, "branch"),
      liveUrl: textField(formData, "liveUrl"),
      note: textField(formData, "note"),
    });
    refresh();
    return { status: "success" };
  } catch (error) {
    return toProjectError(error);
  }
}

export async function retrySubmissionAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await retrySubmission(textField(formData, "submissionId") ?? "");
    refresh();
    return { status: "success" };
  } catch (error) {
    return toProjectError(error);
  }
}

export async function markReviewViewedAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await markReviewViewed(textField(formData, "submissionId") ?? "");
    revalidatePath("/");
    return { status: "success" };
  } catch (error) {
    return toProjectError(error);
  }
}
