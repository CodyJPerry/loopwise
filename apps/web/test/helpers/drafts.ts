// Fixtures for the program drafting tests: a valid research result and a valid working-depth draft
// built from the ids and urls a test supplies. Synthetic text only; no network, no model.
import type { ProgramDraft, ProgramResearch } from "contracts";

export type DraftFixtureRefs = {
  libraryId?: string;
  researchUrl?: string;
  curriculumUrl?: string;
};

export const CURRICULUM_A = "https://be-curricula.example.com/handbook";
export const CURRICULUM_B = "https://be-curricula.example.com/syllabus";

export function researchResult(sourceUrls: string[]): ProgramResearch {
  return {
    summary: "The standard curricula teach basics first, then practice, then a project.",
    curricula: [
      { title: "The handbook", url: CURRICULUM_A, why: "Official order of topics." },
      { title: "A university syllabus", url: CURRICULUM_B, why: "Adds a project at the end." },
    ],
    sources: sourceUrls.map((url, i) => ({
      url,
      title: `Research source ${i + 1}`,
      kind: "article" as const,
      subjects: ["widgets"],
      covers: `What source ${i + 1} covers.`,
      level: "core" as const,
    })),
  };
}

const course = (n: number, over: Partial<ProgramDraft["courses"][number]> = {}) => ({
  title: `Course ${n}`,
  goal: `Goal of course ${n}.`,
  objectives: [`Explain idea ${n}`, `Build example ${n}`],
  hours: 8,
  prerequisites: n > 1 ? [n - 1] : [],
  kind: "core" as const,
  why_here: `Comes after course ${n - 1}.`,
  library_source_ids: [] as string[],
  research_source_urls: [] as string[],
  ...over,
});

/** Five courses, 40 hours, the capstone last: valid for depth "working". */
export function validDraft(refs: DraftFixtureRefs = {}): ProgramDraft {
  const courses = [1, 2, 3, 4, 5].map((n) => course(n));
  courses[0]!.library_source_ids = refs.libraryId ? [refs.libraryId] : [];
  courses[1]!.research_source_urls = refs.researchUrl ? [refs.researchUrl] : [];
  courses[4] = course(5, {
    title: "Capstone project",
    kind: "capstone",
    objectives: ["Build a project that uses everything", "Measure how well it works"],
  });
  return {
    title: "Working widgets",
    goal: {
      statement: "Build and ship a small widget service.",
      done_when: ["The service runs", "It has tests"],
    },
    rationale: "Basics first, then practice, then a capstone project.",
    courses,
    reference_urls: refs.curriculumUrl ? [refs.curriculumUrl] : [],
  };
}
