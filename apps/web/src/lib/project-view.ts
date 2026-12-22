// Types the project UI reads (type-only, safe in client components). Built by
// server/services/projects.ts; see .claude/tasks/projects-contracts.md.

export const PROJECT_DIFFICULTIES = [
  "newbie",
  "junior",
  "intermediate",
  "advanced",
  "guru",
] as const;
export type ProjectDifficulty = (typeof PROJECT_DIFFICULTIES)[number];

export type ProjectKind = "course" | "capstone";
export type BriefStatus = "generating" | "ready" | "failed";
export type SubmissionStatus = "queued" | "fetching" | "reviewing" | "ready" | "failed";
export type StoryStatus = "met" | "partly" | "not_yet" | "cannot_tell";
export type Verdict = "met" | "not_yet";

/**
 * The one label the program card, Today and the topic card show:
 * - no-brief: no project row yet (or the course cannot have one yet);
 * - generating: the brief is being written; brief-failed: it could not be written;
 * - brief-ready: a brief and no submission;
 * - in-review: a submission is queued, fetching or reviewing;
 * - review-failed: the latest submission failed;
 * - not-yet: the latest review is Not Yet; met: some review was Met (sticky).
 */
export type ProjectState =
  | "no-brief"
  | "generating"
  | "brief-failed"
  | "brief-ready"
  | "in-review"
  | "review-failed"
  | "not-yet"
  | "met";

export type StoryView = {
  /** Stable id, "s1", "s2"... */
  id: string;
  text: string;
  /** False for a Bonus story. Bonus stories never affect the verdict. */
  required: boolean;
  checks: string[];
  /**
   * The concepts this story exercises (names only; the internal keys never reach the UI). Empty when the
   * brief was written before concept tags, the course has no topic, or the story is untagged.
   */
  concepts: { name: string }[];
};

export type AssetFile = { filename: string; language: string; content: string };

export type BriefView = {
  title: string;
  pitch: string;
  difficulty: ProjectDifficulty;
  skills: string[];
  estimatedHours: number;
  /** Markdown for `renderLessonMarkdown`. Starts "Your challenge is to build...". */
  briefMarkdown: string;
  /** Required stories first, then Bonus, in the brief's order. */
  stories: StoryView[];
  ideasToTestYourself: string[];
  assets: {
    specMarkdown: string;
    sampleData: AssetFile[];
    starterReadmeMarkdown: string;
    /**
     * `data:image/svg+xml;base64,...`, already checked by `isSafeWireframeSvg`; null when the
     * project has no UI or the SVG was unsafe. Render only as `<img src>`; use the title as alt.
     */
    wireframeDataUri: string | null;
    acceptanceTests: {
      kind: "commands" | "test_file";
      filename: string;
      language: string;
      content: string;
      /** The command the learner runs locally, e.g. "npm test". */
      run: string;
    };
  };
};

export type EvidenceView = {
  path: string;
  lineStart: number;
  lineEnd: number;
  note: string;
  /** GitHub blob link at the reviewed commit, built by `githubBlobUrl`. Open in a new tab. */
  url: string;
};

export type StoryResultView = {
  storyId: string;
  status: StoryStatus;
  feedback: string;
  evidence: EvidenceView[];
};

export type ImprovementView = {
  title: string;
  why: string;
  path: string | null;
  line: number | null;
  /** Blob link for `path`/`line` at the reviewed commit, or null. */
  url: string | null;
  /** Markdown with fenced code; render with `renderLessonMarkdown`. */
  suggestionMarkdown: string;
};

export type ReviewView = {
  summary: string;
  stories: StoryResultView[];
  strengths: string[];
  improvements: ImprovementView[];
  nextSteps: string[];
};

/** What was sent to Claude: paths and counts only, never contents or secret values. */
export type ManifestView = {
  sentCount: number;
  sentBytes: number;
  files: { path: string; bytes: number }[];
  /** Why files were left out: reason ("secret", "binary", "lockfile", "minified", "too-large", "cap"...) and count. */
  skipped: { reason: string; count: number }[];
  /** Secret-looking values replaced by [redacted]. A count, never a value. */
  redactions: number;
};

/**
 * `applied`: this review's evidence was written to concept mastery (`concepts` says for how many).
 * `skipped: "same_commit"`: an earlier review of the same commit already applied it, so nothing
 * was updated again. Both false/null: an older review, a failed one, or one with no tagged stories
 * (show nothing).
 */
export type SubmissionEvidence = {
  applied: boolean;
  concepts: number;
  skipped: "same_commit" | null;
};

export type SubmissionView = {
  id: string;
  status: SubmissionStatus;
  repoUrl: string;
  repoOwner: string;
  repoName: string;
  /** Null means the repo's default branch. */
  ref: string | null;
  commitSha: string | null;
  isPrivate: boolean | null;
  liveUrl: string | null;
  note: string | null;
  /** Null until the review is ready. Computed in code from the required stories. */
  verdict: Verdict | null;
  requiredMet: number | null;
  requiredTotal: number | null;
  review: ReviewView | null;
  manifest: ManifestView | null;
  error: string | null;
  /** False for a ready review the owner has not opened on the project page yet. */
  viewed: boolean;
  /** What this review did to concept mastery; see `SubmissionEvidence`. */
  evidence: SubmissionEvidence;
  createdAt: Date;
  updatedAt: Date;
};

export type ProjectView = {
  /** Null until a brief was ever requested. */
  projectId: string | null;
  programId: string;
  programTitle: string;
  courseId: string;
  courseTitle: string;
  coursePosition: number;
  kind: ProjectKind;
  /** Null when no brief was requested yet. */
  briefStatus: BriefStatus | null;
  briefError: string | null;
  brief: BriefView | null;
  state: ProjectState;
  /** First Met review, sticky. */
  metAt: Date | null;
  /** Required stories met / total in the latest ready review (for the gate reason). */
  requiredMet: number;
  requiredTotal: number;
  /** Newest first. */
  submissions: SubmissionView[];
  /** A submission is queued, fetching or reviewing: poll every 5 s. */
  inFlight: boolean;
  /** "Get the project brief" may be pressed (no row, or none generating or ready). */
  canRequest: boolean;
  /** "Regenerate brief" may be pressed (a brief exists and no submission does). */
  canRegenerate: boolean;
  /** "Submit for review" / "Improve solution" may be pressed. */
  canSubmit: boolean;
  /**
   * Why the project is unavailable (course locked, or a companion's final project before the last
   * section has started), else null.
   */
  unavailableReason: string | null;
  /**
   * True for the one final project of a companion program (kind is "capstone", it sits on the
   * last section's course). Label it "Final project" with the program title, not "Course n
   * project". It never gates anything.
   */
  companionFinal: boolean;
};

/** The small summary on program cards, Today and the topic card. */
export type ProjectSummary = {
  courseId: string;
  programId: string;
  kind: ProjectKind;
  state: ProjectState;
  /** Brief title when there is a brief. */
  title: string | null;
  difficulty: ProjectDifficulty | null;
  requiredMet: number;
  requiredTotal: number;
  /** A ready review the owner has not opened yet. */
  unviewedReview: boolean;
  /** `/programs/<programId>/courses/<courseId>/project` */
  href: string;
  /** The final project of a companion program (on its last section's course); never gates. */
  companionFinal: boolean;
  /** Set only for a companion final project that cannot start yet ("Start Section 3: X first."). */
  lockedReason: string | null;
};

export const projectHref = (programId: string, courseId: string) =>
  `/programs/${programId}/courses/${courseId}/project`;

/**
 * One course project that Today may turn into a `project` step. `getProjectsForToday()` returns
 * these for every ordinary program's non-completed course that has a project row, or whose
 * modules are all mastered with no Met project (this is what unlocks the next course).
 */
export type TodayProject = {
  courseId: string;
  programId: string;
  programTitle: string;
  courseTitle: string;
  kind: ProjectKind;
  state: ProjectState;
  title: string | null;
  requiredMet: number;
  requiredTotal: number;
  /** A ready review the owner has not opened yet. */
  unviewedReview: boolean;
  /** The course has a topic (reading started). False for a project-only course. */
  hasTopic: boolean;
  /**
   * Every module of the course's topic is mastered (from its latest path; false when there is no
   * path or no modules yet). True when the course has no topic: it then finishes on a Met review
   * alone. A topicless course is only returned once it has a project row.
   */
  modulesMastered: boolean;
  /** Latest submission or brief change, for "most recent". */
  lastActiveAt: Date;
  href: string;
  /**
   * A companion program's final project. Never blocking: `modulesMastered` is false for it, so
   * `pickProject` treats it as an ordinary step. Returned only once it is available (the last
   * section has started) or already has a project row.
   */
  companionFinal: boolean;
};

export type CompanionSection = {
  title: string;
  topicId: string | null;
  completedAt: Date | null;
};

export type CompanionFinalProjectState =
  { state: "available" } | { state: "locked"; reason: string };

/**
 * A companion program's final project is available once the LAST section has started (it has a
 * topic or is completed), and locked before that. Pure; `sections` are in course order.
 * Nothing about it gates a section.
 */
export function companionFinalProjectState(
  sections: readonly CompanionSection[],
): CompanionFinalProjectState {
  const last = sections[sections.length - 1];
  if (!last) return { state: "locked", reason: "This program has no sections yet." };
  if (last.topicId !== null || last.completedAt !== null) return { state: "available" };
  return { state: "locked", reason: `Start Section ${sections.length}: ${last.title} first.` };
}
