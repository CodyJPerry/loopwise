"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { createTopic, deleteTopic, updateTopic, type TopicInput } from "@/server/services/topics";
import { textField, toActionError } from "./result";

/** Raw form values; the service validates them with topicInputSchema. */
function topicFields(formData: FormData): TopicInput {
  return {
    title: textField(formData, "title") ?? "",
    depth: textField(formData, "depth") as TopicInput["depth"],
    goal: textField(formData, "goal"),
    // Only the Edit topic form sends this field; absent means "leave the setting alone".
    codeLanguage: (textField(formData, "codeLanguage") || undefined) as TopicInput["codeLanguage"],
  };
}

export async function createTopicAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let topicId: string;
  try {
    topicId = (await createTopic(topicFields(formData))).id;
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath("/");
  revalidatePath("/learn");
  redirect(`/topics/${topicId}`);
}

export async function updateTopicAction(
  topicId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await updateTopic(topicId, topicFields(formData));
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath("/");
  revalidatePath("/learn");
  revalidatePath(`/topics/${topicId}`);
  return { status: "success", message: "Saved." };
}

export async function deleteTopicAction(topicId: string): Promise<ActionState> {
  try {
    await deleteTopic(topicId);
  } catch (error) {
    return toActionError(error);
  }
  revalidatePath("/");
  revalidatePath("/learn");
  redirect("/");
}
