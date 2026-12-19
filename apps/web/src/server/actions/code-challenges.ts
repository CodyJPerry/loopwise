"use server";

import type { ActionState } from "@/lib/action-state";
import {
  checkHidden,
  runExamples,
  type HiddenSummary,
  type RunExamplesResult,
} from "@/server/services/code-challenges";
import { toActionError } from "./result";

type ErrorState = Extract<ActionState, { status: "error" }>;

export type RunExamplesState = { status: "success"; result: RunExamplesResult } | ErrorState;
export type CheckCodeState = { status: "success"; result: HiddenSummary } | ErrorState;

/** Run: the visible examples only. Nothing is stored. Allowed in practice and in an assessment. */
export async function runExamplesAction(
  activityId: string,
  code: string,
): Promise<RunExamplesState> {
  try {
    return { status: "success", result: await runExamples(activityId, code) };
  } catch (error) {
    return toActionError(error) as ErrorState;
  }
}

/** Check: all hidden tests, practice only. Nothing is stored. */
export async function checkCodeAction(activityId: string, code: string): Promise<CheckCodeState> {
  try {
    return { status: "success", result: await checkHidden(activityId, code) };
  } catch (error) {
    return toActionError(error) as ErrorState;
  }
}
