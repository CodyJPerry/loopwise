// Display rules for the Library page. Pure, so the copy is tested without rendering. Subject
// normalization itself is lib/subjects.ts; the preview reuses it so it matches what is saved.
import { MAX_SUBJECTS, normalizeSubjects } from "@/lib/subjects";

export type LibraryKind = "article" | "youtube" | "pdf";
/** What `listSubjects` returns per subject. */
export type SubjectCount = { subject: string; count: number };
/** What `listStarterPacks` returns per pack. */
export type StarterPackSummary = {
  subject: string;
  label: string;
  entryCount: number;
  alreadyInLibrary: number;
};

export const KIND_LABEL: Record<LibraryKind, string> = {
  article: "Article",
  youtube: "Video",
  pdf: "PDF",
};

/** "Not used yet", "Used in 1 topic", "Used in 3 topics". */
export function usedInLabel(count: number): string {
  if (count <= 0) return "Not used yet";
  return `Used in ${count} ${count === 1 ? "topic" : "topics"}`;
}

/** The first subject every entry shares, in the first entry's order; null when none is shared. */
export function sharedSubject(entries: { subjects: string[] }[]): string | null {
  const [first, ...rest] = entries;
  if (!first) return null;
  return first.subjects.find((s) => rest.every((e) => e.subjects.includes(s))) ?? null;
}

/** A starting title for "Start a topic": the shared subject in sentence case, or the only title. */
export function suggestedTopicTitle(
  entries: { title: string; subjects: string[] }[],
  display: (subject: string) => string,
): string {
  if (entries.length === 1) return entries[0]!.title;
  const subject = sharedSubject(entries);
  if (!subject) return "";
  const words = display(subject);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Splits the subjects field the way the action does (commas or newlines), for the live preview. */
export function previewSubjects(text: string, max = MAX_SUBJECTS): string[] {
  return normalizeSubjects(text.split(/[,\n]/)).slice(0, max);
}

/** Where a proposed entry came from, in words. */
export function originLabel(origin: "owner" | "starter_pack" | "research"): string {
  switch (origin) {
    case "owner":
      return "Added by you";
    case "starter_pack":
      return "From a starter pack";
    case "research":
      return "Suggested by research";
  }
}

/**
 * The service sends subject problems ("Add at least one subject.", "Use at most 8 subjects.") as
 * the form-level message. Returns that message so a form can show it under the Subjects field.
 */
export function subjectsMessage(state: {
  status: string;
  message?: string;
  fieldErrors?: Partial<Record<string, string>>;
}): string | undefined {
  if (state.status !== "error") return undefined;
  if (state.fieldErrors?.subjects) return state.fieldErrors.subjects;
  return state.message && /\bsubjects?\b/i.test(state.message) ? state.message : undefined;
}
