"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import type { ProgramDepth } from "@/lib/course-state";
import { INTAKE_PURPOSES, type DraftIntake, type IntakePurpose } from "@/lib/program-draft";
import {
  acceptDraft,
  createDraft,
  discardDraft,
  redraftCourse,
  retryDraft,
  saveDraftEdits,
} from "@/server/services/program-drafts";
import { textField, toActionError } from "./result";

// Every action is (prev, formData) -> ActionState. Ids travel as hidden fields. redirect() throws,
// so it is always called outside the try blocks. Each press below is the owner's: it is the only
// thing that starts a Claude call.

function refresh(draftId?: string) {
  revalidatePath("/learn");
  revalidatePath("/");
  if (draftId) revalidatePath(`/programs/drafts/${draftId}`);
}

/** The three optional intake answers from the wizard's fields; blank fields are left out. */
function intakeFrom(formData: FormData): DraftIntake {
  const intake: DraftIntake = {};
  const knows = textField(formData, "knows")?.trim();
  if (knows) intake.knows = knows;
  const purpose = textField(formData, "purpose");
  if (purpose && (INTAKE_PURPOSES as readonly string[]).includes(purpose)) {
    intake.purpose = purpose as IntakePurpose;
  }
  const note = textField(formData, "purposeNote")?.trim();
  if (note) intake.purposeNote = note;
  const hours = textField(formData, "hoursPerWeek")?.trim();
  if (hours) intake.hoursPerWeek = Number(hours);
  return intake;
}

export async function createDraftAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let draftId: string;
  try {
    ({ draftId } = await createDraft({
      subject: textField(formData, "subject") ?? "",
      depth: textField(formData, "depth") as ProgramDepth,
      intake: intakeFrom(formData),
      research: textField(formData, "research") === "on",
    }));
  } catch (error) {
    return toActionError(error);
  }
  refresh();
  redirect(`/programs/drafts/${draftId}`);
}

export async function saveDraftEditsAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const draftId = textField(formData, "draftId") ?? "";
  try {
    let raw: unknown;
    try {
      raw = JSON.parse(textField(formData, "draft") ?? "");
    } catch {
      return {
        status: "error",
        message: "Could not read the draft. Reload the page and try again.",
      };
    }
    const { warnings } = await saveDraftEdits(draftId, raw);
    refresh(draftId);
    return { status: "success", message: warnings.join("\n") || undefined };
  } catch (error) {
    return toActionError(error);
  }
}

export async function redraftCourseAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const draftId = textField(formData, "draftId") ?? "";
  try {
    await redraftCourse(
      draftId,
      Number(textField(formData, "index")),
      textField(formData, "instruction"),
    );
    refresh(draftId);
    return { status: "success" };
  } catch (error) {
    return toActionError(error);
  }
}

export async function retryDraftAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const draftId = textField(formData, "draftId") ?? "";
  try {
    await retryDraft(draftId);
    refresh(draftId);
    return { status: "success" };
  } catch (error) {
    return toActionError(error);
  }
}

export async function discardDraftAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const draftId = textField(formData, "draftId") ?? "";
  try {
    await discardDraft(draftId);
  } catch (error) {
    return toActionError(error);
  }
  refresh(draftId);
  redirect("/learn");
}

export async function acceptDraftAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const draftId = textField(formData, "draftId") ?? "";
  let programId: string;
  try {
    ({ programId } = await acceptDraft(draftId));
  } catch (error) {
    return toActionError(error);
  }
  refresh(draftId);
  redirect(`/programs/${programId}`);
}
