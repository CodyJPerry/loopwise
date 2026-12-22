// Reads the project facts the course gate and the cards need, in a fixed number of queries and
// without the heavy columns (brief body, bundle, review). Imports only the schema, so
// `programs.ts` can use it without a cycle with `projects.ts`.
import { desc, inArray, sql } from "drizzle-orm";
import { decideProjectState } from "@/lib/project-verdict";
import { projectHref, type ProjectSummary } from "@/lib/project-view";
import type { CourseProjectGate } from "@/lib/course-state";
import type { Db } from "@/server/db/client";
import { courseProjects, projectSubmissions } from "@/server/db/schema";

type CourseProjectRow = {
  id: string;
  kind: "course" | "capstone";
  status: "generating" | "ready" | "failed";
  difficulty: ProjectSummary["difficulty"];
  title: string | null;
  metAt: Date | null;
  requiredTotal: number;
  updatedAt: Date;
};

type LatestSubmission = {
  id: string;
  status: "queued" | "fetching" | "reviewing" | "ready" | "failed";
  verdict: "met" | "not_yet" | null;
  requiredMet: number | null;
  requiredTotal: number | null;
  viewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type CourseProjectFacts = {
  project: CourseProjectRow | null;
  /** The newest submission of any status. */
  latest: LatestSubmission | null;
  /** The newest submission whose review finished. */
  latestReady: LatestSubmission | null;
};

/** Project facts per course id. A course with no project row maps to nulls. */
export async function loadProjectFacts(
  db: Db,
  courseIds: string[],
): Promise<Map<string, CourseProjectFacts>> {
  const facts = new Map<string, CourseProjectFacts>();
  if (courseIds.length === 0) return facts;
  const projects = await db
    .select({
      id: courseProjects.id,
      courseId: courseProjects.courseId,
      kind: courseProjects.kind,
      status: courseProjects.status,
      difficulty: courseProjects.difficulty,
      title: sql<string | null>`${courseProjects.brief}->>'title'`,
      requiredTotal: sql<number>`coalesce((
        select count(*)::int
        from jsonb_array_elements(${courseProjects.brief}->'user_stories') as s
        where (s->>'required')::boolean
      ), 0)`,
      metAt: courseProjects.metAt,
      updatedAt: courseProjects.updatedAt,
    })
    .from(courseProjects)
    .where(inArray(courseProjects.courseId, courseIds));
  const courseByProject = new Map<string, string>();
  for (const p of projects) {
    courseByProject.set(p.id, p.courseId);
    facts.set(p.courseId, {
      project: { ...p, kind: p.kind === "capstone" ? "capstone" : "course" },
      latest: null,
      latestReady: null,
    });
  }
  if (projects.length === 0) return facts;

  const submissions = await db
    .select({
      id: projectSubmissions.id,
      projectId: projectSubmissions.projectId,
      status: projectSubmissions.status,
      verdict: projectSubmissions.verdict,
      requiredMet: projectSubmissions.requiredMet,
      requiredTotal: projectSubmissions.requiredTotal,
      viewedAt: projectSubmissions.viewedAt,
      createdAt: projectSubmissions.createdAt,
      updatedAt: projectSubmissions.updatedAt,
    })
    .from(projectSubmissions)
    .where(
      inArray(
        projectSubmissions.projectId,
        projects.map((p) => p.id),
      ),
    )
    .orderBy(desc(projectSubmissions.createdAt));
  for (const s of submissions) {
    const entry = facts.get(courseByProject.get(s.projectId) ?? "");
    if (!entry) continue;
    const row: LatestSubmission = {
      ...s,
      verdict: s.verdict === "met" || s.verdict === "not_yet" ? s.verdict : null,
    };
    entry.latest ??= row;
    if (row.status === "ready") entry.latestReady ??= row;
  }
  return facts;
}

const NO_FACTS: CourseProjectFacts = { project: null, latest: null, latestReady: null };

/** What the course gate needs. `kind` is the course's own kind (core or capstone). */
export function courseProjectGate(
  courseKind: "core" | "capstone",
  facts: CourseProjectFacts = NO_FACTS,
): CourseProjectGate {
  const { project, latestReady } = facts;
  const met = project?.metAt != null;
  const total = project?.requiredTotal ?? 0;
  return {
    required: true,
    met,
    requiredMet: met ? total : (latestReady?.requiredMet ?? 0),
    requiredTotal: total,
    hasBrief: project?.status === "ready",
    kind: courseKind === "capstone" ? "capstone" : "course",
  };
}

/** The card summary for one course. */
export function projectSummaryFor(
  course: { id: string; programId: string; kind: "core" | "capstone" },
  facts: CourseProjectFacts = NO_FACTS,
  /** Set for a companion program's final project: the lock reason from its sections. */
  companion?: { lockedReason: string | null },
): ProjectSummary {
  const gate = courseProjectGate(course.kind, facts);
  const { project, latest } = facts;
  return {
    courseId: course.id,
    programId: course.programId,
    kind: gate.kind,
    state: decideProjectState({
      project: project ? { status: project.status, metAt: project.metAt } : null,
      latest: latest ? { status: latest.status, verdict: latest.verdict } : null,
    }),
    title: project?.title ?? null,
    difficulty: project?.difficulty ?? null,
    requiredMet: gate.requiredMet,
    requiredTotal: gate.requiredTotal,
    unviewedReview: latest?.status === "ready" && latest.viewedAt === null,
    href: projectHref(course.programId, course.id),
    companionFinal: companion !== undefined,
    lockedReason: companion?.lockedReason ?? null,
  };
}
