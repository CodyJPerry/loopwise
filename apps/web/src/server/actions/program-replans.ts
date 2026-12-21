"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/lib/action-state";
import { acceptReplan, dismissReplan, requestReplan } from "@/server/services/program-replans";
import { textField, toActionError } from "./result";

// Every action is (prev, formData). Ids travel as hidden fields. `requestReplanAction` is the
// owner's press that starts the one Claude call; accepting or dismissing makes no call.

function refresh(programId: string) {
  revalidatePath(`/programs/${programId}`);
  revalidatePath("/learn");
  revalidatePath("/");
}

export async function requestReplanAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const programId = textField(formData, "programId") ?? "";
  try {
    await requestReplan(programId, textField(formData, "courseId") ?? "");
    refresh(programId);
    return { status: "success" };
  } catch (error) {
    return toActionError(error);
  }
}

export async function acceptReplanAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    const { programId } = await acceptReplan(textField(formData, "replanId") ?? "");
    refresh(programId);
    return { status: "success" };
  } catch (error) {
    return toActionError(error);
  }
}

export async function dismissReplanAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    const { programId } = await dismissReplan(textField(formData, "replanId") ?? "");
    refresh(programId);
    return { status: "success" };
  } catch (error) {
    return toActionError(error);
  }
}
