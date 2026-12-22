// Service layer: project challenges (Frontend Mentor style) for the courses of ordinary programs.
// Every course has at most one project: Claude writes a brief (user stories are the rubric), the
// owner builds it in their own repo and submits the GitHub address, the server copies the repo
// with the owner's `gh` login, and Claude reviews it story by story.
//
// Rules this file keeps:
// - Every Claude call and every repo fetch starts from an owner press (Get the project brief, Try
//   again, Regenerate brief, Submit for review, Try again). Nothing runs alone: viewing a page,
//   starting a course and passing an assessment never enqueue a brief or a review.
// - The verdict is computed in code (`decideVerdict`): Met iff every required story is met.
// - A Met review is sticky (`met_at` is written once) and finishes the course in the same
//   transaction (`syncCourseCompletionForCourse`), which unlocks the next course.
// - An ordinary program's courses each have a project. A companion program has exactly one, its
//   final project, on the last section's course; it gates nothing. Locked courses cannot start one.
// - Views never carry submitted file contents: the bundle stays on the row, and the manifest view
//   is paths, sizes and counts. Evidence links are built from the stored commit sha.
// - A ready review writes concept mastery evidence (services/project-evidence.ts) in the same
//   transaction, through the practice path: scores only, never FSRS fields, `attempts` or module
//   state.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { ProjectBrief, ProjectReview } from "contracts";
import { isSafeWireframeSvg } from "contracts/project";
import { z } from "zod";
import { getConfig } from "@/config";
import {
  decideProjectState,
  decideVerdict,
  githubBlobUrl,
  githubRepoUrl,
  isInFlight,
  isValidRef,
  parseGithubRepoUrl,
} from "@/lib/project-verdict";
import { pickConceptOffers } from "@/lib/project-evidence";
import {
  companionFinalProjectState,
  type CompanionSection,
  type ProjectKind,
} from "@/lib/project-view";
import type {
  BriefView,
  ImprovementView,
  ManifestView,
  ProjectState,
  ProjectSummary,
  ProjectView,
  ReviewView,
  StoryView,
  SubmissionStatus,
  SubmissionView,
  TodayProject,
} from "@/lib/project-view";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  courseProjects,
  learningPaths,
  pathModules,
  programCourses,
  programDrafts,
  programs,
  projectSubmissions,
  concepts,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { enqueue } from "@/server/jobs/boss";
import { SINGLE_STAGE_CALLS, generationJobOptions } from "@/server/jobs/generation-jobs";
import { QUEUES } from "@/server/jobs/queues";
import { getGenerationClient } from "@/server/llm/client";
import type { AttemptRecord } from "@/server/llm/generate";
import type { LlmClient } from "@/server/llm/types";
import {
  callProjectBrief,
  callProjectReview,
  type BriefCallInput,
  type ProjectCallDeps,
} from "@/server/projects/calls";
import type { ProjectDepth } from "@/server/projects/prompts";
import { fetchRepoBundle, type RepoBundle, type RepoRequest } from "@/server/projects/repo";
import type { BundleFile, RepoManifest } from "@/server/projects/types";
import { applyReviewEvidence } from "@/server/services/project-evidence";
import { handleJobFailure, type JobAttemptInfo } from "@/server/services/generation";
import { loadProjectFacts } from "@/server/services/project-gate";
import {
  getProgram,
  syncCourseCompletionForCourse,
  type CourseView,
} from "@/server/services/programs";

// ─── Types ───────────────────────────────────────────────────────────────────

export type ProjectSubmitInput = {
  repoUrl: string;
  branch?: string;
  liveUrl?: string;
  note?: string;
};

export type ProjectDeps = {
  db?: Db;
  client?: LlmClient;
  model?: string;
  /** Replaces the `gh` download (tests). */
  fetchRepo?: (request: RepoRequest) => Promise<RepoBundle>;
  clock?: () => Date;
};

/** A ServiceError that also says which submit form field it belongs to (null for none). */
export class ProjectFieldError extends ServiceError {
  constructor(
    message: string,
    readonly field: "repoUrl" | "branch" | "liveUrl" | "note" | null,
  ) {
    super(message, "invalid");
    this.name = "ProjectFieldError";
  }
}

export const NOTE_MAX_LENGTH = 500;
const LIVE_URL_MAX_LENGTH = 500;
const COMPANION_NOT_FINAL = "Companion programs have one final project, after the last section.";
const IN_FLIGHT_STATUSES = ["queued", "fetching", "reviewing"] as const;

const idSchema = z.uuid();
const requireId = (id: string, what: string): string => {
  if (!idSchema.safeParse(id).success) {
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
  }
  return id;
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type ProjectRow = typeof courseProjects.$inferSelect;
type SubmissionRow = typeof projectSubmissions.$inferSelect;

function isUniqueViolation(error: unknown): boolean {
  const code =
    (error as { code?: unknown }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;
  return code === "23505";
}

// ─── Course context ──────────────────────────────────────────────────────────

type CourseContext = {
  course: CourseView;
  programId: string;
  programTitle: string;
  companion: boolean;
  /** A companion program's last section, the only one that can hold the final project. */
  isLastSection: boolean;
  /** The program's sections in order (for the final project's lock). */
  sections: CompanionSection[];
};

/** Course and program facts from the program read (so the gate state matches the program page). */
async function loadCourseContext(db: Db, courseId: string): Promise<CourseContext> {
  requireId(courseId, "course");
  const [row] = await db
    .select({ programId: programCourses.programId })
    .from(programCourses)
    .where(eq(programCourses.id, courseId));
  if (!row) throw new ServiceError("That course does not exist.", "not_found");
  const program = await getProgram(row.programId);
  const course = program.courses.find((c) => c.id === courseId);
  if (!course) throw new ServiceError("That course does not exist.", "not_found");
  return {
    course,
    programId: program.id,
    programTitle: program.title,
    companion: program.companion !== undefined,
    isLastSection: program.courses[program.courses.length - 1]?.id === courseId,
    sections: program.courses.map((c) => ({
      title: c.title,
      topicId: c.topicId,
      completedAt: c.completedAt,
    })),
  };
}

/** Why a project cannot start for this course right now, or null. */
function unavailableReason(ctx: CourseContext): string | null {
  if (ctx.companion) {
    if (!ctx.isLastSection) return COMPANION_NOT_FINAL;
    const lock = companionFinalProjectState(ctx.sections);
    return lock.state === "locked" ? lock.reason : null;
  }
  if (ctx.course.state === "locked") {
    return ctx.course.reasons[0] ?? "Finish the previous course first.";
  }
  return null;
}

function requireAvailable(ctx: CourseContext): void {
  const reason = unavailableReason(ctx);
  if (reason) {
    const wrongSection = ctx.companion && !ctx.isLastSection;
    throw new ServiceError(reason, wrongSection ? "invalid" : "conflict");
  }
}

/** A companion's one project is always its capstone; otherwise the course's own kind. */
const projectKindOf = (ctx: CourseContext): ProjectKind =>
  ctx.companion || ctx.course.kind === "capstone" ? "capstone" : "course";

// ─── Views ───────────────────────────────────────────────────────────────────

function wireframeDataUri(svg: string): string | null {
  if (svg.trim() === "" || !isSafeWireframeSvg(svg)) return null;
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

/** Concept names by key (`c1`...), for the chips on each story. Keys that no longer resolve are dropped. */
async function conceptNamesByKey(
  db: Db,
  conceptKeys: Record<string, string> | null,
): Promise<Map<string, string>> {
  if (!conceptKeys) return new Map();
  const ids = Object.values(conceptKeys);
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: concepts.id, name: concepts.name })
    .from(concepts)
    .where(inArray(concepts.id, ids));
  const nameOf = new Map(rows.map((r) => [r.id, r.name]));
  const out = new Map<string, string>();
  for (const [key, id] of Object.entries(conceptKeys)) {
    const name = nameOf.get(id);
    if (name) out.set(key, name);
  }
  return out;
}

function toBriefView(brief: ProjectBrief, names: Map<string, string>): BriefView {
  const stories: StoryView[] = [
    ...brief.user_stories.filter((s) => s.required),
    ...brief.user_stories.filter((s) => !s.required),
  ].map((s) => ({
    id: s.id,
    text: s.text,
    required: s.required,
    checks: s.checks,
    concepts: (s.concepts ?? []).flatMap((key) => {
      const name = names.get(key);
      return name ? [{ name }] : [];
    }),
  }));
  const assets = brief.assets;
  return {
    title: brief.title,
    pitch: brief.pitch,
    difficulty: brief.difficulty,
    skills: brief.skills,
    estimatedHours: brief.estimated_hours,
    briefMarkdown: brief.brief_markdown,
    stories,
    ideasToTestYourself: brief.ideas_to_test_yourself,
    assets: {
      specMarkdown: assets.spec_markdown,
      sampleData: assets.sample_data.map((f) => ({
        filename: f.filename,
        language: f.language,
        content: f.content,
      })),
      starterReadmeMarkdown: assets.starter_readme_markdown,
      wireframeDataUri: wireframeDataUri(assets.wireframe_svg),
      acceptanceTests: {
        kind: assets.acceptance_tests.kind,
        filename: assets.acceptance_tests.filename,
        language: assets.acceptance_tests.language,
        content: assets.acceptance_tests.content,
        run: assets.acceptance_tests.run,
      },
    },
  };
}

function toManifestView(manifest: RepoManifest): ManifestView {
  return {
    sentCount: manifest.sent.length,
    sentBytes: manifest.sentBytes,
    files: manifest.sent.map((f) => ({ path: f.path, bytes: f.bytes })),
    skipped: Object.entries(manifest.skipped)
      .filter(([, count]) => (count ?? 0) > 0)
      .map(([reason, count]) => ({ reason, count: count ?? 0 })),
    redactions: manifest.redactions,
  };
}

function toReviewView(
  review: ProjectReview,
  repo: { owner: string; name: string; sha: string | null },
): ReviewView {
  const link = (path: string, lineStart?: number, lineEnd?: number) =>
    repo.sha
      ? githubBlobUrl({
          owner: repo.owner,
          repo: repo.name,
          sha: repo.sha,
          path,
          lineStart: lineStart ?? null,
          lineEnd: lineEnd ?? null,
        })
      : "";
  return {
    summary: review.summary,
    stories: review.stories.map((s) => ({
      storyId: s.story_id,
      status: s.status,
      feedback: s.feedback,
      evidence: s.evidence.map((e) => ({
        path: e.path,
        lineStart: e.line_start,
        lineEnd: e.line_end,
        note: e.note,
        url: link(e.path, e.line_start, e.line_end),
      })),
    })),
    strengths: review.strengths,
    improvements: review.improvements.map((i): ImprovementView => ({
      title: i.title,
      why: i.why,
      path: i.path === "" ? null : i.path,
      line: i.line > 0 ? i.line : null,
      url: i.path === "" ? null : link(i.path, i.line > 0 ? i.line : undefined),
      suggestionMarkdown: i.suggestion_markdown,
    })),
    nextSteps: review.next_steps,
  };
}

function toSubmissionView(row: Omit<SubmissionRow, "bundle">): SubmissionView {
  const verdict = row.verdict === "met" || row.verdict === "not_yet" ? row.verdict : null;
  return {
    id: row.id,
    status: row.status,
    repoUrl: githubRepoUrl(row.repoOwner, row.repoName),
    repoOwner: row.repoOwner,
    repoName: row.repoName,
    ref: row.ref,
    commitSha: row.commitSha,
    isPrivate: row.isPrivate,
    liveUrl: row.liveUrl,
    note: row.note,
    verdict,
    requiredMet: row.requiredMet,
    requiredTotal: row.requiredTotal,
    review: row.review
      ? toReviewView(row.review, {
          owner: row.repoOwner,
          name: row.repoName,
          sha: row.commitSha,
        })
      : null,
    manifest: row.manifest ? toManifestView(row.manifest) : null,
    error: row.error,
    viewed: row.status !== "ready" || row.viewedAt !== null,
    evidence: {
      applied: row.evidenceAppliedAt !== null && row.evidenceSkipped === null,
      concepts: row.evidenceConcepts ?? 0,
      skipped: row.evidenceSkipped === "same_commit" ? "same_commit" : null,
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const submissionColumns = {
  id: projectSubmissions.id,
  projectId: projectSubmissions.projectId,
  repoOwner: projectSubmissions.repoOwner,
  repoName: projectSubmissions.repoName,
  ref: projectSubmissions.ref,
  commitSha: projectSubmissions.commitSha,
  isPrivate: projectSubmissions.isPrivate,
  liveUrl: projectSubmissions.liveUrl,
  note: projectSubmissions.note,
  status: projectSubmissions.status,
  manifest: projectSubmissions.manifest,
  review: projectSubmissions.review,
  verdict: projectSubmissions.verdict,
  requiredMet: projectSubmissions.requiredMet,
  requiredTotal: projectSubmissions.requiredTotal,
  error: projectSubmissions.error,
  attempts: projectSubmissions.attempts,
  promptVersion: projectSubmissions.promptVersion,
  model: projectSubmissions.model,
  evidenceAppliedAt: projectSubmissions.evidenceAppliedAt,
  evidenceConcepts: projectSubmissions.evidenceConcepts,
  evidenceSkipped: projectSubmissions.evidenceSkipped,
  viewedAt: projectSubmissions.viewedAt,
  createdAt: projectSubmissions.createdAt,
  updatedAt: projectSubmissions.updatedAt,
};

// ─── Reads ───────────────────────────────────────────────────────────────────

/** Everything the project page shows. Always returns a view; not_found only for an unknown course. */
export async function getProjectForCourse(
  courseId: string,
  deps: ProjectDeps = {},
): Promise<ProjectView> {
  const db = deps.db ?? defaultDb;
  const ctx = await loadCourseContext(db, courseId);
  const unavailable = unavailableReason(ctx);
  const [project] = await db
    .select()
    .from(courseProjects)
    .where(eq(courseProjects.courseId, courseId));
  const submissions = project
    ? await db
        .select(submissionColumns)
        .from(projectSubmissions)
        .where(eq(projectSubmissions.projectId, project.id))
        .orderBy(desc(projectSubmissions.createdAt))
    : [];
  const views = submissions.map((s) => toSubmissionView(s));
  const latest = views[0] ?? null;
  const latestReady = views.find((v) => v.status === "ready") ?? null;
  const inFlight = views.some((v) => isInFlight(v.status));
  const state: ProjectState = decideProjectState({
    project: project ? { status: project.status, metAt: project.metAt } : null,
    latest: latest ? { status: latest.status, verdict: latest.verdict } : null,
  });
  const brief = project?.status === "ready" && project.brief ? project.brief : null;
  const requiredTotal = brief ? brief.user_stories.filter((s) => s.required).length : 0;
  const requiredMet = project?.metAt ? requiredTotal : (latestReady?.requiredMet ?? 0);
  return {
    projectId: project?.id ?? null,
    programId: ctx.programId,
    programTitle: ctx.programTitle,
    courseId,
    courseTitle: ctx.course.title,
    coursePosition: ctx.course.position,
    kind: projectKindOf(ctx),
    briefStatus: project?.status ?? null,
    briefError: project?.status === "failed" ? project.error : null,
    brief: brief
      ? toBriefView(brief, await conceptNamesByKey(db, project?.conceptKeys ?? null))
      : null,
    state,
    metAt: project?.metAt ?? null,
    requiredMet,
    requiredTotal,
    submissions: views,
    inFlight,
    canRequest: unavailable === null && (!project || project.status === "failed"),
    canRegenerate: unavailable === null && project?.status === "ready" && submissions.length === 0,
    canSubmit: unavailable === null && project?.status === "ready" && !inFlight,
    unavailableReason: unavailable,
    companionFinal: ctx.companion && ctx.isLastSection,
  };
}

/** One summary per course in course order; a companion program has only its final project. */
export async function listProjectsForProgram(programId: string): Promise<ProjectSummary[]> {
  requireId(programId, "program");
  const program = await getProgram(programId);
  return program.courses.flatMap((c) => (c.project ? [c.project] : []));
}

/** The topic page card: null when the topic is not a course of an ordinary program. */
export async function getProjectSummaryForTopic(
  topicId: string,
  deps: ProjectDeps = {},
): Promise<ProjectSummary | null> {
  const db = deps.db ?? defaultDb;
  const [row] = await db
    .select({ id: programCourses.id, programId: programCourses.programId })
    .from(programCourses)
    .where(eq(programCourses.topicId, topicId));
  if (!row) return null;
  const program = await getProgram(row.programId);
  if (program.companion !== undefined) return null;
  return program.courses.find((c) => c.id === row.id)?.project ?? null;
}

/**
 * Projects Today may turn into a step: every non-completed, unlocked course of an ordinary
 * program that has a project not yet Met, or whose modules are all mastered with no Met project.
 */
export async function getProjectsForToday(deps: ProjectDeps = {}): Promise<TodayProject[]> {
  const db = deps.db ?? defaultDb;
  const rows = await db.select({ id: programs.id }).from(programs);
  const out: TodayProject[] = [];
  for (const { id } of rows) {
    // A program deleted mid-call is skipped, like a topic in getTodayPlanInput.
    const program = await getProgram(id).catch(() => null);
    if (!program) continue;
    if (program.companion !== undefined) {
      const final = await companionFinalForToday(db, program);
      if (final) out.push(final);
      continue;
    }
    const candidates = program.courses.filter(
      (c) => c.state !== "completed" && c.state !== "locked" && c.project,
    );
    if (candidates.length === 0) continue;
    const facts = await loadProjectFacts(
      db,
      candidates.map((c) => c.id),
    );
    for (const course of candidates) {
      const summary = course.project!;
      if (summary.state === "met") continue;
      const modulesMastered =
        course.topicId === null ||
        (course.progress !== null &&
          course.progress.moduleCount > 0 &&
          course.progress.masteredCount === course.progress.moduleCount);
      const hasProject = summary.state !== "no-brief";
      if (!hasProject && !(modulesMastered && course.topicId !== null)) continue;
      const fact = facts.get(course.id);
      out.push({
        courseId: course.id,
        programId: program.id,
        programTitle: program.title,
        courseTitle: course.title,
        kind: summary.kind,
        state: summary.state,
        title: summary.title,
        requiredMet: summary.requiredMet,
        requiredTotal: summary.requiredTotal,
        unviewedReview: summary.unviewedReview,
        hasTopic: course.topicId !== null,
        modulesMastered,
        lastActiveAt: fact?.latest?.updatedAt ?? fact?.project?.updatedAt ?? program.createdAt,
        href: summary.href,
        companionFinal: false,
      });
    }
  }
  return out.sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());
}

/**
 * A companion program's final project as a Today item: only once the last section has started and
 * the project is not Met. `modulesMastered` is always false, so it can never rank as blocking.
 */
async function companionFinalForToday(
  db: Db,
  program: Awaited<ReturnType<typeof getProgram>>,
): Promise<TodayProject | null> {
  const course = program.courses[program.courses.length - 1];
  const summary = course?.project;
  if (!course || !summary || summary.state === "met" || summary.lockedReason !== null) return null;
  const facts = await loadProjectFacts(db, [course.id]);
  const fact = facts.get(course.id);
  return {
    courseId: course.id,
    programId: program.id,
    programTitle: program.title,
    courseTitle: course.title,
    kind: "capstone",
    state: summary.state,
    title: summary.title,
    requiredMet: summary.requiredMet,
    requiredTotal: summary.requiredTotal,
    unviewedReview: summary.unviewedReview,
    hasTopic: course.topicId !== null,
    modulesMastered: false,
    lastActiveAt: fact?.latest?.updatedAt ?? fact?.project?.updatedAt ?? program.createdAt,
    href: summary.href,
    companionFinal: true,
  };
}

export type BuildingProject = {
  courseId: string;
  programId: string;
  title: string;
  href: string;
  phase: "generating" | "needs-attention";
  detail: string;
  programTitle: string;
};

/** Briefs being written and submissions being reviewed, for Learn's "Being built" strip. */
export async function listBuildingProjects(deps: ProjectDeps = {}): Promise<BuildingProject[]> {
  const db = deps.db ?? defaultDb;
  const rows = await db
    .select({
      courseId: courseProjects.courseId,
      programId: courseProjects.programId,
      status: courseProjects.status,
      error: courseProjects.error,
      kind: courseProjects.kind,
      courseTitle: programCourses.title,
      programTitle: programs.title,
      companion: sql<boolean>`${programs.companionUrl} is not null`,
      title: sql<string | null>`${courseProjects.brief}->>'title'`,
      updatedAt: courseProjects.updatedAt,
      inFlight: sql<boolean>`exists (
        select 1 from project_submissions s
        where s.project_id = ${courseProjects.id}
          and s.status::text in ('queued', 'fetching', 'reviewing')
      )`,
    })
    .from(courseProjects)
    .innerJoin(programCourses, eq(programCourses.id, courseProjects.courseId))
    .innerJoin(programs, eq(programs.id, courseProjects.programId))
    .where(
      sql`${courseProjects.status}::text = 'generating' or exists (
        select 1 from project_submissions s
        where s.project_id = ${courseProjects.id}
          and s.status::text in ('queued', 'fetching', 'reviewing')
      )`,
    )
    .orderBy(desc(courseProjects.updatedAt));
  return rows.map((r) => {
    const label = r.companion
      ? "Final project"
      : r.kind === "capstone"
        ? "Capstone project"
        : "Course project";
    const generating = r.status === "generating";
    return {
      courseId: r.courseId,
      programId: r.programId,
      title: r.title ?? `${label}: ${r.companion ? r.programTitle : r.courseTitle}`,
      href: `/programs/${r.programId}/courses/${r.courseId}/project`,
      phase: "generating" as const,
      detail: generating ? `${label}: writing the brief` : `${label}: reviewing your repo`,
      programTitle: r.programTitle,
    };
  });
}

// ─── Job options and shared helpers ──────────────────────────────────────────

/** Collects one log line per model call; the service keeps them on the row's `attempts`. */
function callRecorder() {
  const calls: Record<string, unknown>[] = [];
  const record = async (a: AttemptRecord) => {
    calls.push({
      stage: a.stage,
      attempt: a.attempt,
      ok: a.validationOk,
      latencyMs: a.latencyMs,
      inputTokens: a.usage.inputTokens,
      outputTokens: a.usage.outputTokens,
      cacheReadTokens: a.usage.cacheReadTokens,
      errors: a.validationErrors.slice(0, 5),
    });
  };
  return { record, calls };
}

function callDeps(
  deps: ProjectDeps,
  model: string,
  record: ProjectCallDeps["record"],
): ProjectCallDeps {
  return { client: deps.client ?? getGenerationClient(), model, record };
}

// ─── Brief: request, retry, regenerate ───────────────────────────────────────

async function enqueueBrief(db: Db, projectId: string): Promise<void> {
  try {
    await enqueue(
      QUEUES.generateProjectBrief,
      { projectId },
      generationJobOptions(SINGLE_STAGE_CALLS),
    );
  } catch (error) {
    console.error("[projects] could not queue the brief job:", error);
    await db
      .update(courseProjects)
      .set({ status: "failed", error: "Could not start the brief. Try again." })
      .where(and(eq(courseProjects.id, projectId), eq(courseProjects.status, "generating")));
    throw new ServiceError("Could not start the brief. Try again.", "unavailable");
  }
}

/** Starts (or restarts) the brief of a course: inserts or resets the row, then queues the job. */
async function startBrief(
  courseId: string,
  mode: "request" | "retry" | "regenerate",
  deps: ProjectDeps,
): Promise<void> {
  const db = deps.db ?? defaultDb;
  const ctx = await loadCourseContext(db, courseId);
  requireAvailable(ctx);
  const [project] = await db
    .select({ id: courseProjects.id, status: courseProjects.status })
    .from(courseProjects)
    .where(eq(courseProjects.courseId, courseId));

  if (mode === "regenerate") {
    if (!project || project.status !== "ready") {
      throw new ServiceError("There is no brief to regenerate.", "conflict");
    }
    const [{ count } = { count: 0 }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(projectSubmissions)
      .where(eq(projectSubmissions.projectId, project.id));
    if (count > 0) {
      throw new ServiceError(
        "This project already has a submission, so its brief can't be replaced.",
        "conflict",
      );
    }
  } else if (mode === "retry") {
    if (!project || project.status !== "failed") {
      throw new ServiceError("Only a brief that failed can be tried again.", "conflict");
    }
  } else if (project?.status === "generating") {
    throw new ServiceError("The brief is already being written.", "conflict");
  } else if (project?.status === "ready") {
    throw new ServiceError("This course already has a project brief.", "conflict");
  }

  let projectId: string;
  if (!project) {
    try {
      const [row] = await db
        .insert(courseProjects)
        .values({
          courseId,
          programId: ctx.programId,
          kind: projectKindOf(ctx),
          status: "generating",
        })
        .returning({ id: courseProjects.id });
      projectId = row!.id;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ServiceError("The brief is already being written.", "conflict");
      }
      throw error;
    }
  } else {
    projectId = project.id;
    await db
      .update(courseProjects)
      .set({ status: "generating", error: null, brief: null, difficulty: null, conceptKeys: null })
      .where(eq(courseProjects.id, projectId));
  }
  await enqueueBrief(db, projectId);
}

/** "Get the project brief". Also starts a brief that failed, like Try again. */
export async function requestProjectBrief(courseId: string, deps: ProjectDeps = {}): Promise<void> {
  const db = deps.db ?? defaultDb;
  const [failed] = await db
    .select({ id: courseProjects.id })
    .from(courseProjects)
    .where(and(eq(courseProjects.courseId, courseId), eq(courseProjects.status, "failed")));
  await startBrief(courseId, failed ? "retry" : "request", deps);
}

export async function retryProjectBrief(courseId: string, deps: ProjectDeps = {}): Promise<void> {
  await startBrief(courseId, "retry", deps);
}

/** Replaces a ready brief. Refused as soon as any submission exists. */
export async function regenerateProjectBrief(
  courseId: string,
  deps: ProjectDeps = {},
): Promise<void> {
  await startBrief(courseId, "regenerate", deps);
}

// ─── Brief job ───────────────────────────────────────────────────────────────

/** Concepts of a topic in the order a brief is offered them: easier first, then by name. */
async function orderedConcepts(db: Db, topicId: string) {
  return db
    .select({ id: concepts.id, name: concepts.name })
    .from(concepts)
    .where(eq(concepts.topicId, topicId))
    .orderBy(concepts.difficulty, concepts.name);
}

async function briefPromptInput(
  db: Db,
  project: ProjectRow,
): Promise<{ input: BriefCallInput; conceptKeys: Record<string, string> | null }> {
  const [row] = await db
    .select({
      companionUrl: programs.companionUrl,
      programTitle: programs.title,
      programGoal: programs.goal,
      goalChecks: programs.goalChecks,
      depth: programs.depth,
      draftedFrom: programs.draftedFrom,
    })
    .from(programs)
    .where(eq(programs.id, project.programId));
  if (!row) throw new ServiceError("That program no longer exists.", "not_found");
  const courses = await db
    .select()
    .from(programCourses)
    .where(eq(programCourses.programId, project.programId))
    .orderBy(programCourses.position);
  const course = courses.find((c) => c.id === project.courseId);
  if (!course) throw new ServiceError("That course no longer exists.", "not_found");

  let intake: BriefCallInput["intake"] = null;
  if (row.draftedFrom) {
    const [draft] = await db
      .select({ intake: programDrafts.intake })
      .from(programDrafts)
      .where(eq(programDrafts.id, row.draftedFrom));
    intake = draft?.intake ?? null;
  }

  let topic: BriefCallInput["topic"] = null;
  if (course.topicId) {
    const conceptRows = await orderedConcepts(db, course.topicId);
    const moduleRows = await db
      .select({ title: pathModules.title })
      .from(pathModules)
      .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
      .where(
        and(
          eq(learningPaths.topicId, course.topicId),
          sql`${learningPaths.version} = (select max(version) from learning_paths where topic_id = ${course.topicId})`,
        ),
      )
      .orderBy(pathModules.position);
    if (conceptRows.length > 0 || moduleRows.length > 0) {
      topic = { concepts: conceptRows.map((c) => c.name), modules: moduleRows.map((m) => m.title) };
    }
  }

  // Concepts the stories may be tagged with: the course's topic, or for a capstone (ordinary or a
  // companion's final project) a round robin across every course's topic. None for a topicless course.
  const isCapstone = project.kind === "capstone";
  const offerLists = isCapstone
    ? await Promise.all(
        courses.map(async (c) => ({
          courseNumber: c.position,
          concepts: c.topicId ? await orderedConcepts(db, c.topicId) : [],
        })),
      )
    : [
        {
          courseNumber: null,
          concepts: course.topicId ? await orderedConcepts(db, course.topicId) : [],
        },
      ];
  const offers = pickConceptOffers(offerLists);
  const conceptKeys =
    offers.length > 0 ? Object.fromEntries(offers.map((o) => [o.key, o.id])) : null;

  const depth = row.depth as ProjectDepth;
  const input: BriefCallInput = {
    programTitle: row.programTitle,
    programGoal: row.programGoal ?? "",
    goalChecks: row.goalChecks ?? [],
    depth,
    checkDepth: depth,
    intake,
    courseNumber: course.position,
    courseCount: courses.length,
    kind: project.kind === "capstone" ? "capstone" : "course",
    course: {
      title: course.title,
      goal: course.goal,
      objectives: course.objectives ?? [],
      hours: course.hours,
      whyHere: course.whyHere,
    },
    topic,
    conceptOffers: offers.map((o) => ({ key: o.key, name: o.name, courseNumber: o.courseNumber })),
    courses: isCapstone
      ? courses.map((c) => ({
          position: c.position,
          title: c.title,
          objectives: c.objectives ?? [],
        }))
      : [],
    companion: row.companionUrl !== null,
  };
  return { input, conceptKeys };
}

/**
 * Job handler: one call writes the brief. Retryable CLI errors rethrow so pg-boss retries; any
 * other failure marks the project failed with a readable message. Writes only while `generating`.
 */
export async function runProjectBrief(
  projectId: string,
  info: JobAttemptInfo = { lastAttempt: true },
  deps: ProjectDeps = {},
): Promise<void> {
  const db = deps.db ?? defaultDb;
  const [project] = await db.select().from(courseProjects).where(eq(courseProjects.id, projectId));
  if (!project || project.status !== "generating") return;

  const log = callRecorder();
  const model = deps.model ?? getConfig().models.generation;
  const saveAttempts = () =>
    db
      .update(courseProjects)
      .set({ attempts: log.calls })
      .where(eq(courseProjects.id, projectId))
      .then(() => undefined);
  try {
    const { input, conceptKeys } = await briefPromptInput(db, project);
    const result = await callProjectBrief(input, callDeps(deps, model, log.record));
    if (result.notes.length > 0) log.calls.push({ stage: "project-brief", notes: result.notes });
    await db
      .update(courseProjects)
      .set({
        status: "ready",
        brief: result.brief,
        conceptKeys,
        difficulty: result.brief.difficulty,
        error: null,
        attempts: log.calls,
        promptVersion: result.promptVersion,
        model,
      })
      .where(and(eq(courseProjects.id, projectId), eq(courseProjects.status, "generating")));
  } catch (error) {
    await saveAttempts().catch(() => undefined);
    await handleJobFailure(`project brief ${projectId}`, error, info, {
      fail: async (message) => {
        await db
          .update(courseProjects)
          .set({ status: "failed", error: message })
          .where(and(eq(courseProjects.id, projectId), eq(courseProjects.status, "generating")));
      },
      note: async (message) => {
        await db
          .update(courseProjects)
          .set({ error: message })
          .where(and(eq(courseProjects.id, projectId), eq(courseProjects.status, "generating")));
      },
    });
  }
}

// ─── Submit, retry, viewed ───────────────────────────────────────────────────

const noteSchema = z.string().trim().max(NOTE_MAX_LENGTH);

function parseSubmitInput(input: ProjectSubmitInput) {
  const parsed = parseGithubRepoUrl(input.repoUrl ?? "");
  if (!parsed) {
    throw new ProjectFieldError(
      "Use the address of a GitHub repo, like https://github.com/owner/repo.",
      "repoUrl",
    );
  }
  let ref = parsed.ref;
  const branch = input.branch?.trim();
  if (branch) {
    if (!isValidRef(branch)) {
      throw new ProjectFieldError("That branch name does not look right.", "branch");
    }
    ref = branch;
  }

  let liveUrl: string | null = null;
  const rawLive = input.liveUrl?.trim();
  if (rawLive) {
    const url = URL.canParse(rawLive) ? new URL(rawLive) : null;
    if (
      !url ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      rawLive.length > LIVE_URL_MAX_LENGTH
    ) {
      throw new ProjectFieldError("Use a full https address, or leave it empty.", "liveUrl");
    }
    liveUrl = url.toString();
  }

  const note = noteSchema.safeParse(input.note ?? "");
  if (!note.success) {
    throw new ProjectFieldError(`Keep the note under ${NOTE_MAX_LENGTH} characters.`, "note");
  }
  return { owner: parsed.owner, repo: parsed.repo, ref, liveUrl, note: note.data || null };
}

async function enqueueReview(db: Db, submissionId: string): Promise<void> {
  try {
    await enqueue(
      QUEUES.reviewProjectSubmission,
      { submissionId },
      generationJobOptions(SINGLE_STAGE_CALLS),
    );
  } catch (error) {
    console.error("[projects] could not queue the review job:", error);
    await db
      .update(projectSubmissions)
      .set({ status: "failed", error: "Could not start the review. Try again." })
      .where(and(eq(projectSubmissions.id, submissionId), eq(projectSubmissions.status, "queued")));
    throw new ServiceError("Could not start the review. Try again.", "unavailable");
  }
}

const IN_FLIGHT_CONFLICT = "A review is already running for this project.";

/** "Submit for review". Validates, records the submission and queues the fetch and review. */
export async function submitProject(
  courseId: string,
  input: ProjectSubmitInput,
  deps: ProjectDeps = {},
): Promise<{ submissionId: string }> {
  const db = deps.db ?? defaultDb;
  const ctx = await loadCourseContext(db, courseId);
  requireAvailable(ctx);
  const [project] = await db
    .select({ id: courseProjects.id, status: courseProjects.status })
    .from(courseProjects)
    .where(eq(courseProjects.courseId, courseId));
  if (!project || project.status !== "ready") {
    throw new ServiceError("Get the project brief first.", "conflict");
  }
  const submit = parseSubmitInput(input);

  const [busy] = await db
    .select({ id: projectSubmissions.id })
    .from(projectSubmissions)
    .where(
      and(
        eq(projectSubmissions.projectId, project.id),
        inArray(projectSubmissions.status, [...IN_FLIGHT_STATUSES]),
      ),
    );
  if (busy) throw new ServiceError(IN_FLIGHT_CONFLICT, "conflict");

  let submissionId: string;
  try {
    const [row] = await db
      .insert(projectSubmissions)
      .values({
        projectId: project.id,
        repoOwner: submit.owner,
        repoName: submit.repo,
        ref: submit.ref,
        liveUrl: submit.liveUrl,
        note: submit.note,
        status: "queued",
      })
      .returning({ id: projectSubmissions.id });
    submissionId = row!.id;
  } catch (error) {
    if (isUniqueViolation(error)) throw new ServiceError(IN_FLIGHT_CONFLICT, "conflict");
    throw error;
  }
  await enqueueReview(db, submissionId);
  return { submissionId };
}

async function requireSubmission(db: Db, submissionId: string) {
  requireId(submissionId, "submission");
  const [row] = await db
    .select({
      id: projectSubmissions.id,
      projectId: projectSubmissions.projectId,
      status: projectSubmissions.status,
    })
    .from(projectSubmissions)
    .where(eq(projectSubmissions.id, submissionId));
  if (!row) throw new ServiceError("That submission does not exist.", "not_found");
  return row;
}

/** Try again for a submission that failed. Starts over from the fetch. */
export async function retrySubmission(submissionId: string, deps: ProjectDeps = {}): Promise<void> {
  const db = deps.db ?? defaultDb;
  const row = await requireSubmission(db, submissionId);
  if (row.status !== "failed") {
    throw new ServiceError("Only a review that failed can be tried again.", "conflict");
  }
  try {
    await db
      .update(projectSubmissions)
      .set({
        status: "queued",
        error: null,
        manifest: null,
        bundle: null,
        review: null,
        verdict: null,
        requiredMet: null,
        requiredTotal: null,
        commitSha: null,
        isPrivate: null,
        viewedAt: null,
      })
      .where(and(eq(projectSubmissions.id, submissionId), eq(projectSubmissions.status, "failed")));
  } catch (error) {
    if (isUniqueViolation(error)) throw new ServiceError(IN_FLIGHT_CONFLICT, "conflict");
    throw error;
  }
  await enqueueReview(db, submissionId);
}

/** The owner opened a ready review on the project page. Makes no call. */
export async function markReviewViewed(
  submissionId: string,
  deps: ProjectDeps = {},
): Promise<void> {
  const db = deps.db ?? defaultDb;
  await requireSubmission(db, submissionId);
  await db
    .update(projectSubmissions)
    .set({ viewedAt: (deps.clock ?? (() => new Date()))() })
    .where(
      and(
        eq(projectSubmissions.id, submissionId),
        eq(projectSubmissions.status, "ready"),
        sql`${projectSubmissions.viewedAt} is null`,
      ),
    );
}

// ─── Review job ──────────────────────────────────────────────────────────────

const RUNNING_SUBMISSION: SubmissionStatus[] = ["queued", "fetching", "reviewing"];

async function setSubmission(
  db: Db,
  id: string,
  from: SubmissionStatus[],
  patch: Partial<typeof projectSubmissions.$inferInsert>,
): Promise<boolean> {
  const rows = await db
    .update(projectSubmissions)
    .set(patch)
    .where(and(eq(projectSubmissions.id, id), inArray(projectSubmissions.status, from)))
    .returning({ id: projectSubmissions.id });
  return rows.length > 0;
}

/**
 * Job handler: fetch the repo (skipped when a retry already stored the bundle), then one review
 * call. One transaction writes the review, the code-computed verdict and the counts, sets `met_at`
 * once, and finishes the course when it is now complete. Retryable CLI errors rethrow.
 */
export async function runProjectReview(
  submissionId: string,
  info: JobAttemptInfo = { lastAttempt: true },
  deps: ProjectDeps = {},
): Promise<void> {
  const db = deps.db ?? defaultDb;
  const clock = deps.clock ?? (() => new Date());
  const [row] = await db
    .select()
    .from(projectSubmissions)
    .where(eq(projectSubmissions.id, submissionId));
  if (!row || !RUNNING_SUBMISSION.includes(row.status)) return;
  const [project] = await db
    .select()
    .from(courseProjects)
    .where(eq(courseProjects.id, row.projectId));

  const log = callRecorder();
  const model = deps.model ?? getConfig().models.review;
  try {
    if (!project?.brief || project.status !== "ready") {
      throw new ServiceError("The project brief is not ready.", "conflict");
    }
    const brief = project.brief;

    let bundle = row.bundle;
    let manifest = row.manifest;
    let commitSha = row.commitSha;
    if (!bundle || !manifest || !commitSha) {
      if (!(await setSubmission(db, submissionId, RUNNING_SUBMISSION, { status: "fetching" }))) {
        return;
      }
      const fetched = await (deps.fetchRepo ?? fetchRepoBundle)({
        owner: row.repoOwner,
        repo: row.repoName,
        ref: row.ref,
      });
      bundle = fetched.files;
      manifest = fetched.manifest;
      commitSha = fetched.commitSha;
      await setSubmission(db, submissionId, ["fetching"], {
        status: "reviewing",
        commitSha,
        isPrivate: fetched.isPrivate,
        manifest,
        bundle,
      });
    } else {
      await setSubmission(db, submissionId, RUNNING_SUBMISSION, { status: "reviewing" });
    }

    const result = await callProjectReview(
      {
        brief,
        note: row.note,
        liveUrl: row.liveUrl,
        repoName: `${row.repoOwner}/${row.repoName}`,
        commitSha,
        files: bundle as BundleFile[],
        skippedCount: Object.values(manifest.skipped).reduce((sum, n) => sum + (n ?? 0), 0),
      },
      callDeps(deps, model, log.record),
    );

    const verdict = decideVerdict(brief.user_stories, result.review.stories);
    const now = clock();
    const [owner] = await db
      .select({ companionUrl: programs.companionUrl })
      .from(programs)
      .where(eq(programs.id, project.programId));
    const isCompanionProgram = owner?.companionUrl != null;
    await db.transaction(async (tx: Tx) => {
      const stored = await tx
        .update(projectSubmissions)
        .set({
          status: "ready",
          review: result.review,
          verdict: verdict.verdict,
          requiredMet: verdict.requiredMet,
          requiredTotal: verdict.requiredTotal,
          error: null,
          attempts: log.calls,
          promptVersion: result.promptVersion,
          model,
          viewedAt: null,
        })
        .where(
          and(eq(projectSubmissions.id, submissionId), eq(projectSubmissions.status, "reviewing")),
        )
        .returning({ id: projectSubmissions.id });
      if (stored.length === 0) return;
      // Evidence for every ready review, Met or not (same transaction, applied once).
      await applyReviewEvidence(tx, submissionId, now);
      if (verdict.verdict !== "met") return;
      await tx
        .update(courseProjects)
        .set({ metAt: now })
        .where(and(eq(courseProjects.id, project.id), sql`${courseProjects.metAt} is null`));
      // A companion's final project gates nothing, so it never completes a section.
      if (!isCompanionProgram) await syncCourseCompletionForCourse(tx, project.courseId, now);
    });
  } catch (error) {
    await db
      .update(projectSubmissions)
      .set({ attempts: log.calls })
      .where(eq(projectSubmissions.id, submissionId))
      .catch(() => undefined);
    await handleJobFailure(`project review ${submissionId}`, error, info, {
      fail: async (message) => {
        await setSubmission(db, submissionId, RUNNING_SUBMISSION, {
          status: "failed",
          error: message,
        });
      },
      note: async (message) => {
        await setSubmission(db, submissionId, RUNNING_SUBMISSION, { error: message });
      },
    });
  }
}

// ─── Startup sweep ───────────────────────────────────────────────────────────

const INTERRUPTED = "Interrupted; try again";

/**
 * The worker's startup sweep calls this after cancelling the active jobs: a brief still
 * `generating` and a submission still queued, fetching or reviewing lost their job, so they are
 * failed (never re-queued: every call is owner-pressed). Rows whose job is still waiting in the
 * queue are left alone. Returns how many rows it failed.
 */
export async function failInterruptedProjects(
  db: Db,
  waiting: { briefs: ReadonlySet<string>; submissions: ReadonlySet<string> } = {
    briefs: new Set(),
    submissions: new Set(),
  },
  /** Tests only: touch just these ids (the development database is shared). */
  onlyIds?: { projects?: string[]; submissions?: string[] },
): Promise<number> {
  let count = 0;
  const briefs = await db
    .select({ id: courseProjects.id })
    .from(courseProjects)
    .where(
      and(
        inArray(courseProjects.status, ["generating"]),
        onlyIds?.projects ? inArray(courseProjects.id, onlyIds.projects) : undefined,
      ),
    );
  const goneBriefs = briefs.filter((b) => !waiting.briefs.has(b.id)).map((b) => b.id);
  if (goneBriefs.length > 0) {
    await db
      .update(courseProjects)
      .set({ status: "failed", error: INTERRUPTED })
      .where(inArray(courseProjects.id, goneBriefs));
    count += goneBriefs.length;
  }
  const subs = await db
    .select({ id: projectSubmissions.id })
    .from(projectSubmissions)
    .where(
      and(
        inArray(projectSubmissions.status, [...IN_FLIGHT_STATUSES]),
        onlyIds?.submissions ? inArray(projectSubmissions.id, onlyIds.submissions) : undefined,
      ),
    );
  const goneSubs = subs.filter((s) => !waiting.submissions.has(s.id)).map((s) => s.id);
  if (goneSubs.length > 0) {
    await db
      .update(projectSubmissions)
      .set({ status: "failed", error: INTERRUPTED })
      .where(inArray(projectSubmissions.id, goneSubs));
    count += goneSubs.length;
  }
  return count;
}
