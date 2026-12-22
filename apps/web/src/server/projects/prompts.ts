// Prompt builders for the project calls. Pure: they turn rows into the text that fills the prompt
// files under prompts/. Anything the learner wrote goes inside a data tag, with angle brackets
// stripped so it cannot close the tag. Submitted code is never altered except to number its lines.
import type { ProjectBrief } from "contracts";
import { allowedDifficulties, maxProjectHours, PROJECT_LIMITS } from "contracts/project";
import type { DraftIntake } from "@/lib/program-draft";
import { intakeBlock } from "@/server/drafting/prompts";
import type { BundleFile } from "./types";

export { clean } from "@/server/drafting/prompts";

export type ProjectDepth = "overview" | "working" | "deep";
export type ProjectKind = "course" | "capstone";

const strip = (text: string) => text.replace(/[<>]/g, "").trim();

const list = (items: readonly string[]) =>
  items.length > 0 ? items.map((i) => `- ${strip(i)}`).join("\n") : "(none given)";

/** The rules that differ between a course project and a capstone, as prompt text. */
export function kindGuidance(
  kind: ProjectKind,
  depth: ProjectDepth,
  courseHours: number | null,
): { guidance: string; difficultyLevels: string; maxHours: number; requiredRange: string } {
  const [reqMin, reqMax] = PROJECT_LIMITS.requiredStories[kind];
  const difficultyLevels = allowedDifficulties(kind, depth).join(" or ");
  const maxHours = maxProjectHours(kind, courseHours ?? (kind === "capstone" ? 10 : 4));
  const guidance =
    kind === "capstone"
      ? "This is the capstone, the project that proves the whole program. It should pull together what the earlier courses taught into one real, shippable thing, and it is the finish line of the program. It may take most of the course's hours."
      : `This is a course project: a small, focused build that practises only what this course taught. It must fit in ${maxHours} hour${maxHours === 1 ? "" : "s"} for a learner who did the course, and it must not need anything from later courses.`;
  return {
    guidance,
    difficultyLevels,
    maxHours,
    requiredRange: `${reqMin} to ${reqMax}`,
  };
}

export type BriefPromptInput = {
  programTitle: string;
  programGoal: string;
  goalChecks: string[];
  depth: ProjectDepth;
  intake: DraftIntake | null;
  courseNumber: number;
  courseCount: number;
  kind: ProjectKind;
  course: {
    title: string;
    goal: string | null;
    objectives: string[];
    hours: number | null;
    whyHere: string | null;
  };
  /** Concept names and module titles of the course topic, when it has one. */
  topic: { concepts: string[]; modules: string[] } | null;
  /**
   * The concepts stories may be tagged with, as short keys (`c1`...). Empty when the course has no
   * topic: the prompt then tells the model to leave the tags out. `courseNumber` is set for a
   * capstone, which draws concepts from every course.
   */
  conceptOffers: { key: string; name: string; courseNumber: number | null }[];
  /** Capstone only: every course of the program. */
  courses: { position: number; title: string; objectives: string[] }[];
  /** A companion program's final project (the program follows a video course). */
  companion: boolean;
};

export const COMPANION_NOTE =
  "This program follows a video course; the final project should use what the whole course taught.";

/** The concept list and the tagging rule, as prompt text. */
export function conceptRules(offers: BriefPromptInput["conceptOffers"]): {
  block: string;
  rules: string;
} {
  if (offers.length === 0) {
    return {
      block: "",
      rules: "No concepts are offered for this project, so leave `concepts` out of every story.",
    };
  }
  const lines = offers.map(
    (o) => `- ${o.key}: ${strip(o.name)}${o.courseNumber ? ` (course ${o.courseNumber})` : ""}`,
  );
  return {
    block: [
      "<concepts>",
      "Concepts a story can exercise. Use the key (c1, c2...) in `concepts`, never the name:",
      ...lines,
      "</concepts>",
    ].join("\n"),
    rules:
      "Tag each story in `concepts` with 1 to 3 keys from the list in <concepts> that the story really exercises. Every required story needs at least one tag. Use only keys from that list. Bonus stories may be untagged.",
  };
}

/** The variables the brief prompt needs, ready for `renderPrompt`. */
export function briefVars(input: BriefPromptInput): Record<string, string | number> {
  const rules = kindGuidance(input.kind, input.depth, input.course.hours);
  const offered = conceptRules(input.conceptOffers);
  const topicBlock = input.topic
    ? [
        "<topic>",
        // The concept list moves to <concepts> (keys) once any are offered.
        ...(input.conceptOffers.length > 0
          ? []
          : [
              "Concepts the learner studied in this course:",
              list(input.topic.concepts.slice(0, 40)),
            ]),
        "",
        "Modules, in order:",
        list(input.topic.modules.slice(0, 30)),
        "</topic>",
      ].join("\n")
    : "The learner has not started this course's reading, so build only on its objectives above.";
  const coursesBlock =
    input.kind === "capstone" && input.courses.length > 0
      ? [
          "The program's courses, in order (the capstone builds on all of them):",
          ...input.courses.map(
            (c) =>
              `${c.position}. ${strip(c.title)}: ${c.objectives.map(strip).join("; ") || "(no objectives)"}`,
          ),
        ].join("\n")
      : "";
  const intake = input.intake;
  const projectPurpose = intake?.purpose === "project" && intake.purposeNote?.trim();
  const fitNote = projectPurpose
    ? `The learner wants to build a specific project: "${strip(intake.purposeNote ?? "")}". ${input.kind === "capstone" ? "Build the capstone on that project (for example, converting or extending it) instead of inventing an unrelated one." : "When it fits this course, make the project a small piece of that."}`
    : "";
  return {
    program_title: strip(input.programTitle),
    program_goal: strip(input.programGoal) || "(none given)",
    goal_checks: list(input.goalChecks),
    depth: input.depth,
    intake_block: intake ? `<learner>\n${intakeBlock(intake)}\n</learner>` : "",
    course_number: input.courseNumber,
    course_count: input.courseCount,
    kind: input.kind === "capstone" ? "capstone project" : "course project",
    course_title: strip(input.course.title),
    course_goal: strip(input.course.goal ?? "") || "(none given)",
    course_objectives: list(input.course.objectives),
    course_hours: input.course.hours ?? "not set",
    why_here: strip(input.course.whyHere ?? "") || "(not given)",
    topic_block: topicBlock,
    courses_block: coursesBlock,
    kind_guidance: rules.guidance,
    difficulty_levels: rules.difficultyLevels,
    max_hours: rules.maxHours,
    required_range: rules.requiredRange,
    fit_note: fitNote,
    concept_block: offered.block,
    concept_rules: offered.rules,
    companion_note: input.companion ? COMPANION_NOTE : "",
  };
}

/** Lines of a file with their numbers, so the model can cite them exactly. */
export function numberLines(text: string): string {
  const lines = text.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const width = String(lines.length).length;
  return lines.map((line, i) => `${String(i + 1).padStart(width, " ")}  ${line}`).join("\n");
}

/** `<file path="..." lines="n">` elements. A path with quotes or brackets is escaped. */
export function bundleBlock(files: readonly BundleFile[]): string {
  return files
    .map((f) => {
      const safePath = f.path.replace(/["<>]/g, "_");
      // A closing tag inside code must not end the element early.
      const body = numberLines(f.text).replaceAll("</file", "<\\/file");
      return `<file path="${safePath}" lines="${f.lineCount}">\n${body}\n</file>`;
    })
    .join("\n\n");
}

export type ReviewPromptInput = {
  brief: ProjectBrief;
  note: string | null;
  liveUrl: string | null;
  repoName: string;
  commitSha: string;
  files: readonly BundleFile[];
  skippedCount: number;
};

/** The variables the review prompt needs, ready for `renderPrompt`. */
export function reviewVars(input: ReviewPromptInput): Record<string, string | number> {
  const { brief } = input;
  const stories = brief.user_stories
    .map(
      (s) =>
        `${s.id} | ${s.required ? "required" : "Bonus"} | ${strip(s.text)}\n` +
        s.checks.map((c) => `    check: ${strip(c)}`).join("\n"),
    )
    .join("\n");
  const tests = brief.assets.acceptance_tests;
  const skipped =
    input.skippedCount > 0
      ? ` ${input.skippedCount} other file${input.skippedCount === 1 ? " was" : "s were"} left out (secrets, binaries, lockfiles, generated or oversized files).`
      : "";
  return {
    brief_title: strip(brief.title),
    difficulty: brief.difficulty,
    brief_text: brief.brief_markdown,
    stories_block: stories,
    acceptance_block: `${strip(tests.filename)}, run with: ${strip(tests.run)}\n${tests.content}`,
    note_block: input.note?.trim() ? strip(input.note) : "(no note)",
    live_url: input.liveUrl ?? "(none given)",
    repo_name: strip(input.repoName),
    commit_sha: input.commitSha,
    bundle_summary: `${input.files.length} file${input.files.length === 1 ? "" : "s"} follow.${skipped}`,
    bundle: bundleBlock(input.files),
  };
}
