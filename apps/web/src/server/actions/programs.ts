"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import type { ProgramDepth } from "@/lib/course-state";
import {
  CourseStartedPartiallyError,
  ProgramFieldError,
  createProgram,
  deleteProgram,
  startCourse,
  updatePlannedCourses,
  updateProgram,
} from "@/server/services/programs";
import { textField, toActionError } from "./result";

// Every action is (prev, formData). Ids travel as hidden fields (`programId`, `courseId`).
// redirect() throws, so it is always called outside the try blocks.

/** A field-level program error shows under its field; anything else is a form-level message. */
function toProgramError(error: unknown): ActionState {
  if (error instanceof ProgramFieldError && error.field) {
    return {
      status: "error",
      message: "Check the highlighted fields.",
      fieldErrors: { [error.field]: error.message },
    };
  }
  return toActionError(error);
}

function refreshPrograms(programId?: string) {
  revalidatePath("/programs");
  revalidatePath("/");
  revalidatePath("/topics");
  if (programId) revalidatePath(`/programs/${programId}`);
}

function programFields(formData: FormData) {
  return {
    title: textField(formData, "title") ?? "",
    subject: textField(formData, "subject") ?? "",
    depth: textField(formData, "depth") as ProgramDepth,
    goal: textField(formData, "goal"),
  };
}

const text = (value: FormDataEntryValue | undefined) => (typeof value === "string" ? value : "");

/**
 * Courses arrive as parallel repeated fields (`courseId`, `courseTitle`, `courseGoal`), one of
 * each per row, in order. An empty `courseId` is a new course. A row with no id, no title and no
 * goal is an empty editor row and is dropped; a row with an id is never dropped, so a blanked
 * title reaches the service and fails with the title message.
 */
function courseRows(formData: FormData) {
  const ids = formData.getAll("courseId");
  const titles = formData.getAll("courseTitle");
  const goals = formData.getAll("courseGoal");
  return titles.flatMap((title, index) => {
    const row = {
      id: text(ids[index]) || undefined,
      title: text(title),
      goal: text(goals[index]) || undefined,
    };
    return row.id === undefined && row.title.trim() === "" && !row.goal ? [] : [row];
  });
}

export async function createProgramAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let programId: string;
  try {
    programId = (
      await createProgram({
        ...programFields(formData),
        courses: courseRows(formData).map(({ title, goal }) => ({ title, goal })),
      })
    ).programId;
  } catch (error) {
    return toProgramError(error);
  }
  refreshPrograms();
  redirect(`/programs/${programId}`);
}

export async function updateProgramAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const programId = textField(formData, "programId") ?? "";
  try {
    await updateProgram(programId, programFields(formData));
  } catch (error) {
    return toProgramError(error);
  }
  refreshPrograms(programId);
  return { status: "success", message: "Saved." };
}

/** Replaces the planned tail only; started courses cannot be edited, even with hand-made ids. */
export async function updatePlannedCoursesAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const programId = textField(formData, "programId") ?? "";
  try {
    await updatePlannedCourses(programId, courseRows(formData));
  } catch (error) {
    return toProgramError(error);
  }
  refreshPrograms(programId);
  return { status: "success", message: "Courses saved." };
}

/**
 * Starts the course from the `librarySourceIds` fields and opens its topic. If a source could not
 * be queued the course is started anyway, so the topic opens in that case too.
 */
export async function startCourseAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const courseId = textField(formData, "courseId") ?? "";
  let topicId: string;
  try {
    topicId = (
      await startCourse(courseId, {
        librarySourceIds: formData
          .getAll("librarySourceIds")
          .filter((v): v is string => typeof v === "string"),
      })
    ).topicId;
  } catch (error) {
    if (!(error instanceof CourseStartedPartiallyError)) return toActionError(error);
    topicId = error.topicId;
  }
  refreshPrograms();
  redirect(`/topics/${topicId}`);
}

export async function deleteProgramAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  try {
    await deleteProgram(textField(formData, "programId") ?? "");
  } catch (error) {
    return toActionError(error);
  }
  refreshPrograms();
  redirect("/programs");
}
