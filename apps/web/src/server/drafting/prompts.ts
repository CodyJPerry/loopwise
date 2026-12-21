// Prompt builders for the program drafting calls. Pure: they turn rows and results into the text
// that fills the prompt files under prompts/. Anything the learner or a web page wrote goes inside
// a data tag, with angle brackets stripped so it cannot close the tag.
import { OBJECTIVE_VERBS, draftHoursBand, DRAFT_BUDGET } from "contracts";
import type { DraftDepth, ProgramDraft, ProgramResearch } from "contracts";
import type { DraftIntake } from "@/lib/program-draft";

export const clean = (text: string): string => text.replace(/[<>]/g, "").trim();

const PURPOSE_LABEL = {
  job: "get a job or do better at one",
  project: "build a specific project",
  curiosity: "curiosity",
  other: "another reason",
} as const;

/** The learner's three answers as prompt lines; a calm default when they gave none. */
export function intakeBlock(intake: DraftIntake): string {
  const lines: string[] = [];
  if (intake.knows?.trim()) lines.push(`Already knows: ${clean(intake.knows)}`);
  if (intake.purpose) {
    const note = intake.purposeNote?.trim() ? ` (${clean(intake.purposeNote)})` : "";
    lines.push(`Purpose: ${PURPOSE_LABEL[intake.purpose]}${note}`);
  } else if (intake.purposeNote?.trim()) {
    lines.push(`Purpose: ${clean(intake.purposeNote)}`);
  }
  if (intake.hoursPerWeek) lines.push(`Study time: ${intake.hoursPerWeek} hours a week`);
  return lines.length > 0 ? lines.join("\n") : "The learner gave no background; assume a beginner.";
}

export function budgetVars(depth: DraftDepth) {
  const band = draftHoursBand(depth);
  const [minCourses, maxCourses] = DRAFT_BUDGET[depth].courses;
  return {
    depth,
    hours: DRAFT_BUDGET[depth].hours,
    hours_min: band.min,
    hours_max: band.max,
    course_range: `${minCourses} to ${maxCourses}`,
    verbs: OBJECTIVE_VERBS.join(", "),
  };
}

export type ResearchPromptSource = ProgramResearch["sources"][number];

/** The research result as the draft prompt shows it, or a note that none was done. */
export function researchBlock(research: ProgramResearch | null): string {
  if (!research) {
    return "No web research was done. Leave `research_source_urls` and `reference_urls` empty.";
  }
  const curricula = research.curricula
    .map((c) => `${clean(c.title)} | ${c.url} | ${clean(c.why)}`)
    .join("\n");
  const sources =
    research.sources.length > 0
      ? research.sources
          .map((s) => `${s.url} | ${clean(s.title)} | ${s.kind} | ${s.level} | ${clean(s.covers)}`)
          .join("\n")
      : "(none)";
  return [
    "<research>",
    `Summary: ${clean(research.summary)}`,
    "",
    "Curricula consulted. Each line: title | url | why",
    curricula,
    "",
    "Research sources. Each line: url | title | kind | level | covers",
    sources,
    "</research>",
  ].join("\n");
}

export type LibraryLine = { id: string; title: string; kind: string; url: string };

export function libraryBlock(entries: LibraryLine[]): string {
  return entries.length > 0
    ? entries.map((e) => `${e.id} | ${clean(e.title)} | ${e.kind} | ${e.url}`).join("\n")
    : "(none)";
}

/** The current draft, numbered, for the redraft prompt. */
export function programBlock(draft: ProgramDraft): string {
  const courses = draft.courses
    .map(
      (c, i) =>
        `${i + 1}. ${clean(c.title)} [${c.kind}, ${c.hours} h, builds on ${c.prerequisites.join(", ") || "nothing"}]\n   Goal: ${clean(c.goal)}\n   Objectives: ${c.objectives.map(clean).join("; ")}`,
    )
    .join("\n");
  return `<program>\nTitle: ${clean(draft.title)}\nGoal: ${clean(draft.goal.statement)}\n\n${courses}\n</program>`;
}
