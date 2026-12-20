"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { plural } from "@/lib/format";
import {
  TopicPartiallyCreatedError,
  addLibrarySourceDetailed,
  addLibrarySourcesToTopic,
  archiveLibrarySource,
  importStarterPack,
  reviewLibrarySource,
  saveSourceToLibrary,
  startTopicFromLibrary,
  updateLibrarySource,
} from "@/server/services/library";
import type { TopicInput } from "@/server/services/topics";
import { textField, toActionError } from "./result";

const refreshLibrary = () => revalidatePath("/library");
const refreshTopic = (topicId: string) => revalidatePath(`/topics/${topicId}`);

/** Subjects arrive as one comma or newline separated field; the service normalizes them. */
function subjectsField(formData: FormData): string[] {
  return (textField(formData, "subjects") ?? "").split(/[,\n]/);
}

export async function addLibrarySourceAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    const { existed } = await addLibrarySourceDetailed({
      url: textField(formData, "url") ?? "",
      title: textField(formData, "title") ?? "",
      subjects: subjectsField(formData),
      note: textField(formData, "note"),
    });
    refreshLibrary();
    // An existing entry keeps its own details; say so instead of implying the form was applied.
    return {
      status: "success",
      message: existed
        ? "Already in your library. Edit it to change its details."
        : "Added to the library.",
    };
  } catch (error) {
    return toActionError(error);
  }
}

export async function updateLibrarySourceAction(
  id: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await updateLibrarySource(id, {
      title: textField(formData, "title"),
      subjects: formData.has("subjects") ? subjectsField(formData) : undefined,
      note: textField(formData, "note"),
    });
  } catch (error) {
    return toActionError(error);
  }
  refreshLibrary();
  return { status: "success", message: "Saved." };
}

export async function reviewLibrarySourceAction(
  id: string,
  decision: "approve" | "reject",
  _prev?: ActionState,
  _formData?: FormData,
): Promise<ActionState> {
  try {
    await reviewLibrarySource(id, decision);
  } catch (error) {
    return toActionError(error);
  }
  refreshLibrary();
  return { status: "success", message: decision === "approve" ? "Approved." : "Rejected." };
}

export async function archiveLibrarySourceAction(
  id: string,
  _prev?: ActionState,
  _formData?: FormData,
): Promise<ActionState> {
  try {
    await archiveLibrarySource(id);
  } catch (error) {
    return toActionError(error);
  }
  refreshLibrary();
  return { status: "success", message: "Archived." };
}

export async function importStarterPackAction(
  subject: string,
  _prev?: ActionState,
  _formData?: FormData,
): Promise<ActionState> {
  try {
    const { added, skipped } = await importStarterPack(subject);
    refreshLibrary();
    return {
      status: "success",
      message:
        added === 0
          ? "Nothing new: every source in that pack is already reviewed or in your library."
          : `Added ${added} to review${skipped > 0 ? `, skipped ${skipped} already reviewed or in your library` : ""}.`,
    };
  } catch (error) {
    return toActionError(error);
  }
}

export async function addLibrarySourcesToTopicAction(
  topicId: string,
  librarySourceIds: string[],
): Promise<ActionState> {
  try {
    const { added } = await addLibrarySourcesToTopic(topicId, librarySourceIds);
    refreshTopic(topicId);
    refreshLibrary();
    return {
      status: "success",
      message:
        added === 0
          ? "Those sources are already on this topic."
          : `Added ${plural(added, "source")}. They will appear as they are read.`,
    };
  } catch (error) {
    refreshTopic(topicId);
    return toActionError(error);
  }
}

export async function saveSourceToLibraryAction(
  topicId: string,
  sourceId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await saveSourceToLibrary(sourceId, {
      subjects: subjectsField(formData),
      title: textField(formData, "title") || undefined,
    });
  } catch (error) {
    return toActionError(error);
  }
  refreshTopic(topicId);
  refreshLibrary();
  return { status: "success", message: "Saved to your library." };
}

/**
 * Creates the topic and goes to it. If a source could not be queued the topic still exists, so the
 * learner is taken there as well (the topic page shows which sources arrived).
 */
export async function startTopicFromLibraryAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let topicId: string;
  try {
    topicId = (
      await startTopicFromLibrary({
        title: textField(formData, "title") ?? "",
        depth: textField(formData, "depth") as TopicInput["depth"],
        goal: textField(formData, "goal"),
        // One `librarySourceIds` field per selected entry.
        librarySourceIds: formData.getAll("librarySourceIds").filter((v) => typeof v === "string"),
      })
    ).topicId;
  } catch (error) {
    if (!(error instanceof TopicPartiallyCreatedError)) return toActionError(error);
    topicId = error.topicId;
  }
  refreshLibrary();
  revalidatePath("/topics");
  revalidatePath("/");
  redirect(`/topics/${topicId}`);
}
