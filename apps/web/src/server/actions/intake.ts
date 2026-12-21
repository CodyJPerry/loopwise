"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import {
  startTopicFromLink,
  startTopicFromPaste,
  startTopicFromSubject,
} from "@/server/services/intake";
import type { Depth } from "@/server/services/topics";
import { textField, toActionError } from "./result";

// Form fields: `url` | `text` | `subject` (one per action), `depth` ("skim" | "learn" | "master")
// and an optional `title`. The service validates the depth, so a bad value comes back as a field
// error on `depth`. Each action redirects to /topics/<id> on success and returns ActionState on error.

function common(formData: FormData): { depth: Depth; title: string | undefined } {
  return {
    depth: textField(formData, "depth") as Depth,
    title: textField(formData, "title") || undefined,
  };
}

function finish(topicId: string): never {
  revalidatePath("/learn");
  revalidatePath("/");
  redirect(`/topics/${topicId}`);
}

export async function startFromLinkAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let topicId: string;
  try {
    topicId = (
      await startTopicFromLink({ url: textField(formData, "url") ?? "", ...common(formData) })
    ).topicId;
  } catch (error) {
    return toActionError(error);
  }
  return finish(topicId);
}

export async function startFromPasteAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let topicId: string;
  try {
    topicId = (
      await startTopicFromPaste({ text: textField(formData, "text") ?? "", ...common(formData) })
    ).topicId;
  } catch (error) {
    return toActionError(error);
  }
  return finish(topicId);
}

export async function startFromSubjectAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let topicId: string;
  try {
    const { depth } = common(formData);
    topicId = (
      await startTopicFromSubject({ subject: textField(formData, "subject") ?? "", depth })
    ).topicId;
  } catch (error) {
    return toActionError(error);
  }
  return finish(topicId);
}
