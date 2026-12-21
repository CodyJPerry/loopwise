// Shared, pure types and helpers for companion programs (a program that follows an online course).
// Client-safe: no server imports.

export const COMPANION_SITES = ["master-dev"] as const;
export type CompanionSite = (typeof COMPANION_SITES)[number];

/** The only site today, as a label for "Companion to <course> on <site>". */
export const COMPANION_SITE_LABEL: Record<CompanionSite, string> = { "master-dev": "master.dev" };

/** Whole minutes for a lesson, from its course-relative start and end (both inclusive). */
export function lessonDurationSeconds(
  startSeconds: number | null,
  endSeconds: number | null,
): number | null {
  if (startSeconds === null || endSeconds === null || endSeconds < startSeconds) return null;
  return endSeconds - startSeconds + 1;
}

export function lessonMinutesFromSeconds(durationSeconds: number | null): number | null {
  return durationSeconds === null ? null : Math.max(1, Math.round(durationSeconds / 60));
}

/** What Today needs to suggest the next lesson to watch in an active companion program. */
export type PlanCompanion = {
  programId: string;
  programTitle: string;
  /** The first unwatched lesson in course order, or null when everything is watched. */
  nextLesson: {
    id: string;
    title: string;
    url: string;
    /** From the lesson's timings; null when the outline has none. */
    minutes: number | null;
    /** The section's number, from 1. */
    sectionPosition: number;
  } | null;
  /** Last time the owner touched the program (a watched mark, a started section). */
  lastActiveAt: Date;
};

// ─── The outline source ──────────────────────────────────────────────────────

/** True for the source a companion section starts with (`meta.companion.kind === "outline"`). */
export function isOutlineSource(meta: unknown): boolean {
  const companion = (meta as { companion?: { kind?: unknown } } | null)?.companion;
  return companion?.kind === "outline";
}

export function companionGoal(title: string, instructor: string | undefined): string {
  return instructor ? `Solidify ${title} by ${instructor}` : `Solidify ${title}`;
}

/** The instructor back out of `companionGoal` (the program stores no separate column for it). */
export function instructorFromGoal(goal: string | null): string | undefined {
  const at = goal?.lastIndexOf(" by ") ?? -1;
  return goal && at > 0 && goal.startsWith("Solidify ")
    ? goal.slice(at + 4).trim() || undefined
    : undefined;
}

export type OutlineSourceInput = {
  courseTitle: string;
  instructor?: string;
  courseUrl: string;
  sectionTitle: string;
  sectionPosition: number;
  sectionCount: number;
  lessons: { title: string; description: string | null; minutes: number | null }[];
};

/** Keeps a description from being read as markdown structure (a heading, quote, list or fence). */
function plainParagraph(text: string): string {
  return text.replace(/^([#>`~*+-]|\d+[.)])/, "\\$1");
}

/**
 * The markdown of a section's outline source. Each lesson is a `## Lesson n:` heading with its
 * description, so ingestion makes one chunk per lesson (chunking/outline.ts).
 */
export function buildOutlineMarkdown(input: OutlineSourceInput): string {
  const by = input.instructor ? ` by ${input.instructor}` : "";
  const lines = [
    `# ${input.courseTitle}: ${input.sectionTitle}`,
    "",
    `Course: ${input.courseTitle}${by} (${input.courseUrl})`,
    `Section ${input.sectionPosition} of ${input.sectionCount}. This is the course's public outline: lesson titles and short descriptions only.`,
  ];
  input.lessons.forEach((lesson, index) => {
    const length = lesson.minutes === null ? "" : ` (${lesson.minutes} min)`;
    lines.push(
      "",
      `## Lesson ${index + 1}: ${lesson.title}${length}`,
      "",
      lesson.description ? plainParagraph(lesson.description) : "No description given.",
    );
  });
  return lines.join("\n");
}
