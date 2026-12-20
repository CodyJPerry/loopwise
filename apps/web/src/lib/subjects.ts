// Subjects are normalized tags: "JavaScript" and " javascript " are one subject, "Web APIs" is
// "web-apis". Pure.

export const MAX_SUBJECTS = 8;
export const SUBJECT_MAX_LENGTH = 40;

/** Trims, lowercases and joins whitespace runs with single hyphens. Empty input gives "". */
export function normalizeSubject(subject: string): string {
  return subject.trim().toLowerCase().replace(/\s+/g, "-").replace(/-{2,}/g, "-");
}

/** Normalizes a list: drops empty entries and duplicates, keeps first-seen order. */
export function normalizeSubjects(subjects: readonly string[]): string[] {
  return [...new Set(subjects.map(normalizeSubject).filter((s) => s.length > 0))];
}

/** "web-apis" -> "web apis", for display. */
export const displaySubject = (subject: string): string => subject.replace(/-/g, " ");

const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9+#]+/g) ?? [];

/**
 * True when any of the entry's subjects appears in the topic's title or goal: every word of the
 * subject must be among the topic's words ("node" matches "Node.js basics", "web-apis" needs both
 * "web" and "apis"). Whole-word matching, so "java" does not match "JavaScript".
 */
export function subjectsMatch(
  topic: { title: string; goal?: string | null },
  entrySubjects: readonly string[],
): boolean {
  const topicWords = new Set(words(`${topic.title} ${topic.goal ?? ""}`));
  return entrySubjects.some((subject) => {
    const parts = words(subject);
    return parts.length > 0 && parts.every((w) => topicWords.has(w));
  });
}
