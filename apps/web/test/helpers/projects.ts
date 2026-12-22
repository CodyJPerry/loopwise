// Fixtures for the project challenge tests: a valid brief and review, and rows for projects and
// submissions. Everything is tagged "PJ-" in titles; callers delete through deleteProgram.
import { eq } from "drizzle-orm";
import type { ProjectBrief, ProjectReview } from "contracts";
import type { Db } from "@/server/db/client";
import { courseProjects, programCourses, projectSubmissions } from "@/server/db/schema";
import type { BundleFile, RepoManifest } from "@/server/projects/types";

export const WIREFRAME =
  '<svg viewBox="0 0 375 600" xmlns="http://www.w3.org/2000/svg"><rect x="10" y="10" width="355" height="60" fill="none" stroke="black"/><text x="20" y="45">Todo list</text></svg>';

const story = (n: number, required: boolean) => ({
  id: `s${n}`,
  text: `Add item number ${n} to the list`,
  required,
  checks: [`Item ${n} shows up after pressing Add`],
});

/** A valid course project brief: 3 required stories and 1 Bonus, junior, 2 hours. */
export const projectBrief = (over: Partial<ProjectBrief> = {}): ProjectBrief => ({
  title: "Typed todo API",
  pitch: "Build a tiny typed API for a todo list.",
  difficulty: "junior",
  skills: ["TypeScript", "Node"],
  estimated_hours: 2,
  brief_markdown:
    "Your challenge is to build a small todo API in TypeScript and keep it type safe.",
  user_stories: [story(1, true), story(2, true), story(3, true), story(4, false)],
  ideas_to_test_yourself: ["Add a due date field", "Return a 404 for an unknown id"],
  assets: {
    spec_markdown: "GET /todos returns a list. POST /todos adds one.",
    sample_data: [
      { filename: "todos.json", language: "json", content: '[{"id":1,"title":"Buy milk"}]' },
    ],
    starter_readme_markdown: "# Typed todo API\n\n- [ ] Add a todo\n\nRun npm test.",
    wireframe_svg: "",
    acceptance_tests: {
      kind: "commands",
      filename: "check.sh",
      language: "bash",
      content: "curl -s localhost:3000/todos",
      run: "bash check.sh",
    },
  },
  ...over,
});

/** A valid capstone brief: 6 required and 1 Bonus story, intermediate (working depth). */
export const capstoneBrief = (): ProjectBrief => ({
  ...projectBrief({
    title: "Convert your Node API",
    difficulty: "intermediate",
    estimated_hours: 8,
  }),
  user_stories: [1, 2, 3, 4, 5, 6].map((n) => story(n, true)).concat([story(7, false)]),
});

export const BUNDLE: BundleFile[] = [
  { path: "src/app.ts", text: "export const x = 1;\n".repeat(40), lineCount: 40 },
  { path: "README.md", text: "# Todo\n".repeat(10), lineCount: 10 },
];

export const MANIFEST: RepoManifest = {
  sent: [
    { path: "src/app.ts", bytes: 800, redactions: 0 },
    { path: "README.md", bytes: 70, redactions: 0 },
  ],
  skipped: { secret: 1, lockfile: 1 },
  redactions: 0,
  sentBytes: 870,
};

/** A valid review of `projectBrief()` against `BUNDLE`, every story with the given status. */
export const projectReview = (
  statuses: Record<string, "met" | "partly" | "not_yet" | "cannot_tell"> = {},
  ids = ["s1", "s2", "s3", "s4"],
): ProjectReview => ({
  summary: "A clean start: the list works and the types are tight.",
  stories: ids.map((id) => {
    const status = statuses[id] ?? "met";
    return {
      story_id: id,
      status,
      evidence:
        status === "met"
          ? [{ path: "src/app.ts", line_start: 3, line_end: 12, note: "Handles the story" }]
          : [],
      feedback: status === "met" ? "Works as described." : "Not there yet.",
    };
  }),
  strengths: ["Small, readable functions"],
  improvements: [
    {
      title: "Validate the body",
      why: "Bad input reaches the store.",
      path: "src/app.ts",
      line: 8,
      suggestion_markdown: "Check the title before saving.",
    },
  ],
  next_steps: ["Add a test for the 404 path"],
});

/**
 * The course brief with concept tags: s1 exercises c1, s2 exercises c1 and c2, s3 exercises c2 and
 * the Bonus story s4 exercises c3.
 */
export const taggedBrief = (): ProjectBrief => {
  const brief = projectBrief();
  const tags: Record<string, string[]> = { s1: ["c1"], s2: ["c1", "c2"], s3: ["c2"], s4: ["c3"] };
  brief.user_stories = brief.user_stories.map((s) => ({ ...s, concepts: tags[s.id] ?? [] }));
  return brief;
};

/** Inserts a ready project (with a brief) for a course. */
export async function insertProject(
  db: Db,
  courseId: string,
  opts: {
    kind?: "course" | "capstone";
    brief?: ProjectBrief;
    status?: "generating" | "ready" | "failed";
    /** Concept keys the brief was written with (`{ c1: conceptId }`). */
    conceptKeys?: Record<string, string> | null;
  } = {},
) {
  const [course] = await db
    .select({ programId: programCourses.programId })
    .from(programCourses)
    .where(eq(programCourses.id, courseId));
  const brief = opts.brief ?? projectBrief();
  const status = opts.status ?? "ready";
  const [row] = await db
    .insert(courseProjects)
    .values({
      courseId,
      programId: course!.programId,
      kind: opts.kind ?? "course",
      status,
      brief: status === "ready" ? brief : null,
      conceptKeys: status === "ready" ? (opts.conceptKeys ?? null) : null,
      difficulty: status === "ready" ? brief.difficulty : null,
      error: status === "failed" ? "Brief failed" : null,
    })
    .returning();
  return row!;
}

/** Inserts a submission with a finished review and the verdict computed from `statuses`. */
export async function insertSubmission(
  db: Db,
  projectId: string,
  opts: {
    status?: "queued" | "fetching" | "reviewing" | "ready" | "failed";
    verdict?: "met" | "not_yet" | null;
    requiredMet?: number;
    requiredTotal?: number;
    viewedAt?: Date | null;
  } = {},
) {
  const status = opts.status ?? "ready";
  const done = status === "ready";
  const verdict = done ? (opts.verdict ?? "met") : null;
  const [row] = await db
    .insert(projectSubmissions)
    .values({
      projectId,
      repoOwner: "pj-owner",
      repoName: "pj-repo",
      commitSha: "abc1234",
      isPrivate: true,
      status,
      manifest: done ? MANIFEST : null,
      bundle: done ? BUNDLE : null,
      review: done ? projectReview(verdict === "met" ? {} : { s1: "not_yet" }) : null,
      verdict,
      requiredMet: done ? (opts.requiredMet ?? (verdict === "met" ? 3 : 2)) : null,
      requiredTotal: done ? (opts.requiredTotal ?? 3) : null,
      viewedAt: opts.viewedAt ?? null,
      error: status === "failed" ? "Fetch failed" : null,
    })
    .returning();
  return row!;
}

/** Seeds a Met project for a course: a ready brief, a Met submission and `met_at` set. */
export async function seedMetProject(
  db: Db,
  courseId: string,
  kind: "course" | "capstone" = "course",
) {
  const project = await insertProject(db, courseId, { kind });
  await insertSubmission(db, project.id, { verdict: "met" });
  await db
    .update(courseProjects)
    .set({ metAt: new Date() })
    .where(eq(courseProjects.id, project.id));
  return project;
}
