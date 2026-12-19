"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import {
  addPasteSource,
  addUrlSource,
  pasteSourceSchema,
  retrySource,
  submitTranscript,
  transcriptSchema,
  urlSourceSchema,
} from "@/server/services/sources";
import { textField, toActionError } from "./result";

function refreshTopic(topicId: string) {
  revalidatePath(`/topics/${topicId}`);
}

export async function addUrlSourceAction(
  topicId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    const { url } = urlSourceSchema.parse({ url: textField(formData, "url") ?? "" });
    await addUrlSource(topicId, url);
  } catch (error) {
    return toActionError(error);
  }
  refreshTopic(topicId);
  return { status: "success", message: "Added. It will appear below as it is read." };
}

export async function addPasteSourceAction(
  topicId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    const input = pasteSourceSchema.parse({
      title: textField(formData, "title") ?? "",
      text: textField(formData, "text") ?? "",
    });
    await addPasteSource(topicId, input);
  } catch (error) {
    return toActionError(error);
  }
  refreshTopic(topicId);
  return { status: "success", message: "Added. It will appear below as it is read." };
}

export async function submitTranscriptAction(
  topicId: string,
  sourceId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    const { text } = transcriptSchema.parse({ text: textField(formData, "text") ?? "" });
    await submitTranscript(sourceId, text);
  } catch (error) {
    return toActionError(error);
  }
  refreshTopic(topicId);
  return { status: "success", message: "Transcript saved." };
}

export async function retrySourceAction(topicId: string, sourceId: string): Promise<ActionState> {
  try {
    await retrySource(sourceId);
  } catch (error) {
    return toActionError(error);
  }
  refreshTopic(topicId);
  return { status: "success" };
}
