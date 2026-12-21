// Pure edits on a program draft for the review page. Prerequisites are 1-based course numbers, so
// every structural edit (move, remove, add) renumbers them to keep pointing at the same courses,
// and drops any that would no longer point backwards.
import type { DraftCourse, ProgramDraft } from "contracts/types";

/** Keeps prerequisites that point at an earlier course, sorted and without repeats. */
function backwardOnly(prerequisites: number[], position: number): number[] {
  return [...new Set(prerequisites)].filter((p) => p >= 1 && p < position).sort((a, b) => a - b);
}

/** Applies a new order (`order[newIndex] = oldIndex`) and renumbers every prerequisite. */
function reorder(draft: ProgramDraft, order: number[]): ProgramDraft {
  const newPosition = new Map(order.map((oldIndex, newIndex) => [oldIndex + 1, newIndex + 1]));
  const courses = order.map((oldIndex, newIndex) => {
    const course = draft.courses[oldIndex]!;
    const renumbered = course.prerequisites.flatMap((p) => {
      const next = newPosition.get(p);
      return next === undefined ? [] : [next];
    });
    return { ...course, prerequisites: backwardOnly(renumbered, newIndex + 1) };
  });
  return { ...draft, courses };
}

export function moveCourse(draft: ProgramDraft, from: number, to: number): ProgramDraft {
  const count = draft.courses.length;
  if (from === to || from < 0 || to < 0 || from >= count || to >= count) return draft;
  const order = draft.courses.map((_, i) => i);
  order.splice(to, 0, ...order.splice(from, 1));
  return reorder(draft, order);
}

export function removeCourse(draft: ProgramDraft, index: number): ProgramDraft {
  if (index < 0 || index >= draft.courses.length) return draft;
  return reorder(
    draft,
    draft.courses.map((_, i) => i).filter((i) => i !== index),
  );
}

export const BLANK_COURSE: DraftCourse = {
  title: "",
  goal: "",
  objectives: ["", ""],
  hours: 4,
  prerequisites: [],
  kind: "core",
  why_here: "",
  library_source_ids: [],
  research_source_urls: [],
};

/** Adds a blank core course before the capstone when the last course is one, else at the end. */
export function addCourse(draft: ProgramDraft): { draft: ProgramDraft; index: number } {
  const last = draft.courses.at(-1);
  const index = last?.kind === "capstone" ? draft.courses.length - 1 : draft.courses.length;
  const courses = [...draft.courses, { ...BLANK_COURSE, objectives: ["", ""] }];
  const appended = { ...draft, courses };
  return { draft: moveCourse(appended, courses.length - 1, index), index };
}

export function updateCourse(
  draft: ProgramDraft,
  index: number,
  patch: Partial<DraftCourse>,
): ProgramDraft {
  const courses = draft.courses.map((course, i) =>
    i === index ? { ...course, ...patch } : course,
  );
  return { ...draft, courses };
}

export function totalHours(draft: ProgramDraft): number {
  return draft.courses.reduce((sum, c) => sum + (Number.isFinite(c.hours) ? c.hours : 0), 0);
}

/** "Builds on 2, 3" for the course card; null without prerequisites. */
export function buildsOnLabel(prerequisites: number[]): string | null {
  return prerequisites.length === 0 ? null : `Builds on ${prerequisites.join(", ")}`;
}

/** Trims every text field and drops empty list items, the form the server validates. */
export function cleanDraft(draft: ProgramDraft): ProgramDraft {
  const items = (list: string[]) => list.map((s) => s.trim()).filter((s) => s !== "");
  return {
    ...draft,
    title: draft.title.trim(),
    rationale: draft.rationale.trim(),
    goal: { statement: draft.goal.statement.trim(), done_when: items(draft.goal.done_when) },
    courses: draft.courses.map((c) => ({
      ...c,
      title: c.title.trim(),
      goal: c.goal.trim(),
      why_here: c.why_here.trim(),
      objectives: items(c.objectives),
    })),
  };
}
