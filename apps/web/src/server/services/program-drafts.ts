// Service layer: auto-drafted programs. The owner presses Draft; a background job researches the
// subject on the web (the one call with tools), then drafts a program from the research, the
// intake and the approved library. The owner edits the draft, redrafts single courses, and
// creates the program.
//
// Rules this file keeps:
// - Every Claude call starts from an owner press (Draft, Try again, Redraft). Nothing runs alone.
// - Research sources are only ever PROPOSED into the library (origin "research"). A rejected page is
//   never proposed again, and nothing is ingested until the owner approves it and starts a course.
// - Link checks and model calls live here, not in the library service.
// - Owner edits warn about the depth budget, the capstone and objective verbs but never block on
//   them; only a draft that cannot become a program (forward prerequisites, unknown sources) is
//   refused.
import {
  analyzeProgramDraft,
  type DraftCheckContext,
  type ProgramDraft,
  type ProgramResearch,
} from "contracts";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getConfig } from "@/config";
import { canonicalLibraryUrl, libraryUrlInfo } from "@/lib/library-url";
import {
  GOAL_MAX_LENGTH,
  PROGRAM_DEPTHS,
  TITLE_MAX_LENGTH,
  type ProgramDepth,
} from "@/lib/course-state";
import {
  ACTIVE_DRAFT_STATUSES,
  INTAKE_HOURS_PER_WEEK_MAX,
  INTAKE_KNOWS_MAX_LENGTH,
  INTAKE_PURPOSES,
  INTAKE_PURPOSE_NOTE_MAX_LENGTH,
  MAX_ACTIVE_DRAFTS,
  REDRAFT_INSTRUCTION_MAX_LENGTH,
  weeksEstimate,
  type DraftIntake,
  type DraftRedraft,
  type DraftStatus,
} from "@/lib/program-draft";
import {
  MAX_SUBJECTS,
  SUBJECT_MAX_LENGTH,
  normalizeSubject,
  normalizeSubjects,
} from "@/lib/subjects";
import { db as defaultDb, type Db } from "@/server/db/client";
import { librarySources, programDrafts, programs } from "@/server/db/schema";
import { DRAFT_BUDGET, draftHoursBand } from "contracts";
import { callDraft, callRedraft, callResearch, type CallDeps } from "@/server/drafting/calls";
import { ServiceError } from "@/server/errors";
import { fetchHtml, probeLink } from "@/server/ingest/url";
import { enqueue } from "@/server/jobs/boss";
import { GENERATION_RETRY, semaphoreWaitBudgetSeconds } from "@/server/jobs/generation-jobs";
import { QUEUES } from "@/server/jobs/queues";
import { getGenerationClient } from "@/server/llm/client";
import type { AttemptRecord } from "@/server/llm/generate";
import type { LlmClient } from "@/server/llm/types";
import { handleJobFailure, type JobAttemptInfo } from "@/server/services/generation";
import { listLibrary, proposeResearchSource } from "@/server/services/library";
import { insertProgramWithCourses } from "@/server/services/programs";

// ─── Types ───────────────────────────────────────────────────────────────────

export type CreateDraftInput = {
  /** Free text; normalized to a subject tag. */
  subject: string;
  depth: ProgramDepth;
  intake?: DraftIntake;
  /** Default true. False skips the research call (one call instead of two). */
  research?: boolean;
};

/** A library entry shown on a draft course, with its status right now. */
export type DraftSourceView = {
  id: string;
  title: string;
  url: string;
  domain: string;
  kind: "article" | "youtube" | "pdf";
  status: "approved" | "proposed" | "rejected";
  origin: "owner" | "starter_pack" | "research";
};

export type DraftBudgetView = {
  targetHours: number;
  minHours: number;
  maxHours: number;
  minCourses: number;
  maxCourses: number;
};

export type DraftView = {
  id: string;
  subject: string;
  depth: ProgramDepth;
  intake: DraftIntake;
  researchEnabled: boolean;
  status: DraftStatus;
  /** "Researching current curricula", "Drafting your program" while running; null otherwise. */
  stageLabel: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** The validated draft, then the owner's saved edits. Null until `ready`. */
  draft: ProgramDraft | null;
  researchSummary: string | null;
  /** The curricula the research consulted, as external links for the review page. */
  references: ProgramResearch["curricula"];
  /** Rule breaks that do not block saving or creating (budget, capstone, verbs). */
  warnings: string[];
  /** Problems that block saving and creating (forward prerequisites, unknown sources). */
  errors: string[];
  budget: DraftBudgetView;
  totalHours: number;
  /** "About N weeks" from the intake's hours per week; null without it. */
  weeks: number | null;
  /** Per course, in draft order: the planned library entries (any status, rejected included). */
  courseSources: { library: DraftSourceView[]; research: DraftSourceView[] }[];
  /** Approved library entries for the subject that a course could still add. */
  availableLibrary: DraftSourceView[];
  /** Redraft jobs running or failed, by course index. */
  redrafts: DraftRedraft[];
  acceptedProgramId: string | null;
};

/** What the research pass did with the sources Claude proposed (kept on the draft row). */
export type ResearchReport = {
  proposed: number;
  alreadyInLibrary: number;
  rejectedSkipped: number;
  deadLinks: number;
  invalid: number;
};

/** Seams for tests: the model client, the link check and the clock. */
export type DraftDeps = {
  db?: Db;
  client?: LlmClient;
  model?: string;
  /** True when the page answers. Default: one guarded fetch (PDFs are assumed live). */
  checkLink?: (url: string, kind: string) => Promise<boolean>;
};

const STAGE_LABELS: Partial<Record<DraftStatus, string>> = {
  queued: "Waiting for its turn",
  researching: "Researching current curricula",
  drafting: "Drafting your program",
};
const MAX_RESEARCH_SOURCES = 20;
const LINK_CHECK_CONCURRENCY = 3;
const LINK_CHECK_TIMEOUT_MS = 10_000;
const MAX_LIBRARY_IN_PROMPT = 40;
const MAX_EXISTING_TITLES = 40;
const INTERRUPTED = "Interrupted; try again";

// ─── Validation ──────────────────────────────────────────────────────────────

const idSchema = z.uuid();
const requireId = (id: string, what: string): string => {
  if (!idSchema.safeParse(id).success) {
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
  }
  return id;
};

const intakeSchema = z
  .object({
    knows: z
      .string()
      .trim()
      .max(INTAKE_KNOWS_MAX_LENGTH, `Keep it under ${INTAKE_KNOWS_MAX_LENGTH} characters.`)
      .optional(),
    purpose: z.enum(INTAKE_PURPOSES).optional(),
    purposeNote: z
      .string()
      .trim()
      .max(
        INTAKE_PURPOSE_NOTE_MAX_LENGTH,
        `Keep it under ${INTAKE_PURPOSE_NOTE_MAX_LENGTH} characters.`,
      )
      .optional(),
    hoursPerWeek: z
      .number()
      .min(1, "Hours per week must be at least 1.")
      .max(
        INTAKE_HOURS_PER_WEEK_MAX,
        `Hours per week must be at most ${INTAKE_HOURS_PER_WEEK_MAX}.`,
      )
      .optional(),
  })
  .transform((intake): DraftIntake => {
    const out: DraftIntake = {};
    if (intake.knows) out.knows = intake.knows;
    if (intake.purpose) out.purpose = intake.purpose;
    if (intake.purposeNote) out.purposeNote = intake.purposeNote;
    if (intake.hoursPerWeek) out.hoursPerWeek = intake.hoursPerWeek;
    return out;
  });

const createSchema = z.object({
  subject: z
    .string()
    .transform(normalizeSubject)
    .pipe(
      z
        .string()
        .min(1, "Add a subject.")
        .max(SUBJECT_MAX_LENGTH, `Keep the subject under ${SUBJECT_MAX_LENGTH} characters.`),
    ),
  depth: z.enum(PROGRAM_DEPTHS, { error: "Pick a depth: overview, working or deep." }),
  intake: intakeSchema.default({}),
  research: z.boolean().default(true),
});

const text = (max: number, what: string) =>
  z
    .string()
    .trim()
    .min(1, `Give every ${what} some text.`)
    .max(max, `Keep each ${what} under ${max} characters.`);

/** Shape limits for an owner-edited draft. Looser than Claude's output on purpose (see header). */
const editSchema: z.ZodType<ProgramDraft> = z.object({
  title: text(TITLE_MAX_LENGTH, "title"),
  goal: z.object({
    statement: text(400, "goal"),
    done_when: z.array(text(300, "check")).min(1, "Keep at least one check.").max(8),
  }),
  rationale: z.string().trim().max(1200),
  courses: z
    .array(
      z.object({
        title: text(TITLE_MAX_LENGTH, "course title"),
        goal: z.string().trim().max(GOAL_MAX_LENGTH),
        objectives: z.array(text(300, "objective")).max(6),
        hours: z.number().int().min(1, "Hours must be at least 1.").max(100),
        prerequisites: z.array(z.number().int()).max(10),
        kind: z.enum(["core", "capstone"]),
        why_here: z.string().trim().max(300),
        library_source_ids: z.array(z.string().max(64)).max(12),
        research_source_urls: z.array(z.string().max(2048)).max(12),
      }),
    )
    .min(1, "Keep at least one course.")
    .max(30),
  reference_urls: z.array(z.string().max(2048)).max(8),
});

function parseDraft(raw: unknown): ProgramDraft {
  const parsed = editSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ServiceError(parsed.error.issues[0]?.message ?? "Check the draft and try again.");
  }
  return parsed.data;
}

// ─── Rows and helpers ────────────────────────────────────────────────────────

type DraftRow = typeof programDrafts.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** A database handle or the transaction in progress. */
type Q = Db | Tx;

async function requireRow(db: Q, draftId: string): Promise<DraftRow> {
  requireId(draftId, "draft");
  const [row] = await db.select().from(programDrafts).where(eq(programDrafts.id, draftId));
  if (!row) throw new ServiceError("That draft does not exist.", "not_found");
  return row;
}

/** Same call options as every generation job, with an expiry that covers research and the wait. */
function draftJobOptions(calls: number) {
  const { claudeTimeoutMs, claudeResearchTimeoutMs, generationConcurrency } = getConfig();
  return {
    ...GENERATION_RETRY,
    expireInSeconds:
      Math.ceil((claudeResearchTimeoutMs + claudeTimeoutMs * calls) / 1000) +
      semaphoreWaitBudgetSeconds(claudeTimeoutMs, generationConcurrency) +
      300,
  };
}

function callDeps(deps: DraftDeps, record: CallDeps["record"]): CallDeps {
  const config = getConfig();
  return {
    client: deps.client ?? getGenerationClient(),
    model: deps.model ?? config.models.generation,
    researchTimeoutMs: config.claudeResearchTimeoutMs,
    record,
  };
}

/** Collects one log line per model call; `flush` writes them to the row's `prompt_versions`. */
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

async function mergeVersions(db: Db, draftId: string, patch: Record<string, unknown>) {
  await db
    .update(programDrafts)
    .set({
      promptVersions: sql`${programDrafts.promptVersions} || ${JSON.stringify(patch)}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(programDrafts.id, draftId));
}

async function approvedForSubject(db: Db, subject: string): Promise<DraftSourceView[]> {
  const rows = await listLibrary({ status: "approved", subject });
  return rows.slice(0, MAX_LIBRARY_IN_PROMPT).map(toSourceView);
}

const toSourceView = (e: {
  id: string;
  title: string;
  url: string;
  domain: string;
  kind: DraftSourceView["kind"];
  status: DraftSourceView["status"] | "archived";
  origin: DraftSourceView["origin"];
}): DraftSourceView => ({
  id: e.id,
  title: e.title,
  url: e.url,
  domain: e.domain,
  kind: e.kind,
  // An archived page is hidden everywhere: to a draft it reads as one the owner turned down.
  status: e.status === "archived" ? "rejected" : e.status,
  origin: e.origin,
});

async function existingProgramTitles(db: Db): Promise<string[]> {
  const rows = await db
    .select({ title: programs.title })
    .from(programs)
    .orderBy(desc(programs.updatedAt))
    .limit(MAX_EXISTING_TITLES);
  return rows.map((r) => r.title);
}

/** Library rows a draft refers to, by id and by canonical url. */
async function referencedSources(db: Q, draft: ProgramDraft) {
  const ids = [
    ...new Set(
      draft.courses
        .flatMap((c) => c.library_source_ids)
        .filter((id) => idSchema.safeParse(id).success),
    ),
  ];
  const urls = [...new Set(draft.courses.flatMap((c) => c.research_source_urls))];
  if (ids.length === 0 && urls.length === 0) return [];
  const rows = await db
    .select()
    .from(librarySources)
    .where(
      or(
        ids.length ? inArray(librarySources.id, ids) : undefined,
        urls.length ? inArray(librarySources.url, urls) : undefined,
      ),
    );
  return rows;
}

/** Which ids and urls an edited draft may use: the rows that exist now. */
async function editCheckContext(
  db: Q,
  row: Pick<DraftRow, "depth" | "research">,
  draft: ProgramDraft,
): Promise<DraftCheckContext> {
  const rows = await referencedSources(db, draft);
  return {
    depth: row.depth,
    libraryIds: rows.map((r) => r.id),
    researchUrls: rows.map((r) => r.url),
    curriculumUrls: (row.research?.curricula ?? []).map((c) => c.url),
  };
}

// ─── Creating and reading ────────────────────────────────────────────────────

/** Validates, inserts a `queued` draft and enqueues `draft-program`. Refused with 2 active drafts. */
export async function createDraft(
  input: CreateDraftInput,
  deps: DraftDeps = {},
): Promise<{ draftId: string }> {
  const db = deps.db ?? defaultDb;
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    throw new ServiceError(parsed.error.issues[0]?.message ?? "Check the form.");
  }
  const { subject, depth, intake, research } = parsed.data;

  const [{ active } = { active: 0 }] = await db
    .select({ active: sql<number>`count(*)::int` })
    .from(programDrafts)
    .where(inArray(programDrafts.status, [...ACTIVE_DRAFT_STATUSES]));
  if (active >= MAX_ACTIVE_DRAFTS) {
    throw new ServiceError(
      "Two drafts are already being prepared. Wait for one to finish, or discard one.",
      "conflict",
    );
  }

  const [row] = await db
    .insert(programDrafts)
    .values({ subject, depth, intake, researchEnabled: research })
    .returning({ id: programDrafts.id });
  if (!row) throw new Error("Insert into program_drafts returned no row.");
  await enqueueDraft(db, row.id, research ? 2 : 1);
  return { draftId: row.id };
}

async function enqueueDraft(db: Db, draftId: string, calls: number): Promise<void> {
  try {
    await enqueue(QUEUES.draftProgram, { draftId }, draftJobOptions(calls));
  } catch (error) {
    console.error("[drafts] could not queue the draft job:", error);
    await db
      .update(programDrafts)
      .set({
        status: "failed",
        error: "Could not start the draft. Try again.",
        updatedAt: new Date(),
      })
      .where(eq(programDrafts.id, draftId));
    throw new ServiceError("Could not start the draft. Try again.", "unavailable");
  }
}

export async function getDraft(draftId: string, deps: DraftDeps = {}): Promise<DraftView> {
  const db = deps.db ?? defaultDb;
  const row = await requireRow(db, draftId);
  const draft = row.draft;
  const band = draftHoursBand(row.depth);
  const [minCourses, maxCourses] = DRAFT_BUDGET[row.depth].courses;
  const totalHours = draft ? draft.courses.reduce((sum, c) => sum + c.hours, 0) : 0;

  let warnings: string[] = [];
  let errors: string[] = [];
  let courseSources: DraftView["courseSources"] = [];
  if (draft) {
    ({ warnings, errors } = analyzeProgramDraft(draft, await editCheckContext(db, row, draft)));
    const rows = await referencedSources(db, draft);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const byUrl = new Map(rows.map((r) => [r.url, r]));
    courseSources = draft.courses.map((course) => ({
      library: course.library_source_ids.flatMap((id) => {
        const r = byId.get(id);
        return r ? [toSourceView(r)] : [];
      }),
      research: course.research_source_urls.flatMap((url) => {
        const r = byUrl.get(url);
        return r ? [toSourceView(r)] : [];
      }),
    }));
  }

  return {
    id: row.id,
    subject: row.subject,
    depth: row.depth,
    intake: row.intake,
    researchEnabled: row.researchEnabled,
    status: row.status,
    stageLabel: STAGE_LABELS[row.status] ?? null,
    error: row.error,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    draft,
    researchSummary: row.research?.summary ?? null,
    references: row.research?.curricula ?? [],
    warnings,
    errors,
    budget: {
      targetHours: DRAFT_BUDGET[row.depth].hours,
      minHours: band.min,
      maxHours: band.max,
      minCourses,
      maxCourses,
    },
    totalHours,
    weeks: weeksEstimate(totalHours, row.intake.hoursPerWeek),
    courseSources,
    availableLibrary: row.status === "ready" ? await approvedForSubject(db, row.subject) : [],
    redrafts: row.redrafts,
    acceptedProgramId: row.acceptedProgramId,
  };
}

// ─── Owner actions ───────────────────────────────────────────────────────────

const NOT_READY = "This draft is not ready to edit.";

/** Saves the owner's edits. Returns the warnings; only blocking errors refuse the save. */
export async function saveDraftEdits(
  draftId: string,
  rawDraft: unknown,
  deps: DraftDeps = {},
): Promise<{ warnings: string[] }> {
  const db = deps.db ?? defaultDb;
  const draft = parseDraft(rawDraft);
  return db.transaction(async (tx) => {
    const row = await lockRow(tx, draftId);
    if (row.status !== "ready") throw new ServiceError(NOT_READY);
    if (row.redrafts.some((r) => r.status === "running")) {
      throw new ServiceError("A course is being redrafted. Wait for it to finish, then save.");
    }
    const analysis = analyzeProgramDraft(draft, await editCheckContext(tx, row, draft));
    if (analysis.errors.length > 0) throw new ServiceError(analysis.errors[0]!);
    await tx
      .update(programDrafts)
      .set({ draft, updatedAt: new Date() })
      .where(eq(programDrafts.id, draftId));
    return { warnings: analysis.warnings };
  });
}

async function lockRow(tx: Q, draftId: string): Promise<DraftRow> {
  requireId(draftId, "draft");
  const result = await tx.execute(
    sql`select id from program_drafts where id = ${draftId} for update`,
  );
  if ((result as unknown as { rows: unknown[] }).rows.length === 0) {
    throw new ServiceError("That draft does not exist.", "not_found");
  }
  return requireRow(tx, draftId);
}

/** Enqueues one course redraft (one call). `instruction` is at most 500 characters. */
export async function redraftCourse(
  draftId: string,
  index: number,
  instruction?: string,
  deps: DraftDeps = {},
): Promise<void> {
  const db = deps.db ?? defaultDb;
  const note = instruction?.trim() || undefined;
  if (note && note.length > REDRAFT_INSTRUCTION_MAX_LENGTH) {
    throw new ServiceError(
      `Keep the instruction under ${REDRAFT_INSTRUCTION_MAX_LENGTH} characters.`,
    );
  }
  await db.transaction(async (tx) => {
    const row = await lockRow(tx, draftId);
    if (row.status !== "ready" || !row.draft) throw new ServiceError(NOT_READY);
    if (!Number.isInteger(index) || index < 0 || index >= row.draft.courses.length) {
      throw new ServiceError("That course does not exist.", "not_found");
    }
    if (row.redrafts.some((r) => r.index === index && r.status === "running")) {
      throw new ServiceError("That course is already being redrafted.", "conflict");
    }
    const redrafts: DraftRedraft[] = [
      ...row.redrafts.filter((r) => r.index !== index),
      { index, status: "running", ...(note ? { instruction: note } : {}) },
    ];
    await tx
      .update(programDrafts)
      .set({ redrafts, updatedAt: new Date() })
      .where(eq(programDrafts.id, draftId));
  });
  try {
    await enqueue(
      QUEUES.redraftCourse,
      { draftId, index, ...(note ? { instruction: note } : {}) },
      draftJobOptions(1),
    );
  } catch (error) {
    console.error("[drafts] could not queue the redraft job:", error);
    await setRedraft(db, draftId, index, {
      status: "failed",
      error: "Could not start the redraft.",
    });
    throw new ServiceError("Could not start the redraft. Try again.", "unavailable");
  }
}

/** Re-queues a `failed` draft (the Try again button). Keeps research that already finished. */
export async function retryDraft(draftId: string, deps: DraftDeps = {}): Promise<void> {
  const db = deps.db ?? defaultDb;
  const row = await requireRow(db, draftId);
  if (row.status !== "failed") throw new ServiceError("Only a failed draft can be tried again.");
  const [{ active } = { active: 0 }] = await db
    .select({ active: sql<number>`count(*)::int` })
    .from(programDrafts)
    .where(inArray(programDrafts.status, [...ACTIVE_DRAFT_STATUSES]));
  if (active >= MAX_ACTIVE_DRAFTS) {
    throw new ServiceError(
      "Two drafts are already being prepared. Wait for one to finish.",
      "conflict",
    );
  }
  await db
    .update(programDrafts)
    .set({ status: "queued", error: null, updatedAt: new Date() })
    .where(and(eq(programDrafts.id, draftId), eq(programDrafts.status, "failed")));
  await enqueueDraft(db, draftId, row.research || !row.researchEnabled ? 1 : 2);
}

export async function discardDraft(draftId: string, deps: DraftDeps = {}): Promise<void> {
  const db = deps.db ?? defaultDb;
  const row = await requireRow(db, draftId);
  if (row.status === "accepted") {
    throw new ServiceError("This draft already became a program.");
  }
  await db
    .update(programDrafts)
    .set({ status: "discarded", updatedAt: new Date() })
    .where(eq(programDrafts.id, draftId));
}

/**
 * Creates the program from a `ready` draft, with the goal, its checks, and per course the
 * objectives, hours, why-here and planned sources (approved and proposed library entries; ones the
 * owner rejected are dropped). The draft becomes `accepted`.
 */
export async function acceptDraft(
  draftId: string,
  deps: DraftDeps = {},
): Promise<{ programId: string }> {
  const db = deps.db ?? defaultDb;
  return db.transaction(async (tx) => {
    const row = await lockRow(tx, draftId);
    if (row.status !== "ready" || !row.draft) {
      throw new ServiceError(
        row.status === "accepted" ? "This draft already became a program." : NOT_READY,
      );
    }
    const draft = row.draft;
    const analysis = analyzeProgramDraft(draft, await editCheckContext(tx, row, draft));
    if (analysis.errors.length > 0) throw new ServiceError(analysis.errors[0]!);

    const sources = await referencedSources(tx, draft);
    const usable = sources.filter((s) => s.status === "approved" || s.status === "proposed");
    const byId = new Map(usable.map((s) => [s.id, s.id]));
    const byUrl = new Map(usable.map((s) => [s.url, s.id]));
    const planned = (course: ProgramDraft["courses"][number]): string[] => [
      ...new Set([
        ...course.library_source_ids.flatMap((id) => byId.get(id) ?? []),
        ...course.research_source_urls.flatMap((url) => byUrl.get(url) ?? []),
      ]),
    ];

    const { programId } = await insertProgramWithCourses(
      tx,
      {
        title: draft.title,
        subject: row.subject,
        depth: row.depth,
        goal: draft.goal.statement,
        goalChecks: draft.goal.done_when,
        draftedFrom: row.id,
      },
      draft.courses.map((c) => ({
        title: c.title,
        goal: c.goal || null,
        objectives: c.objectives,
        hours: c.hours,
        whyHere: c.why_here || null,
        plannedSourceIds: planned(c),
        kind: c.kind === "capstone" ? "capstone" : "core",
      })),
    );
    await tx
      .update(programDrafts)
      .set({ status: "accepted", acceptedProgramId: programId, updatedAt: new Date() })
      .where(eq(programDrafts.id, draftId));
    return { programId };
  });
}

// ─── Job: research then draft ────────────────────────────────────────────────

async function setStatus(db: Db, draftId: string, from: DraftStatus[], patch: Partial<DraftRow>) {
  const updated = await db
    .update(programDrafts)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(programDrafts.id, draftId), inArray(programDrafts.status, from)))
    .returning({ id: programDrafts.id });
  return updated.length > 0;
}

const RUNNING: DraftStatus[] = ["queued", "researching", "drafting"];

async function defaultCheckLink(url: string, kind: string): Promise<boolean> {
  // A page is read as HTML; anything else (a PDF) only needs to answer, so probe its first byte.
  if (kind === "pdf") return probeLink(url, { timeoutMs: LINK_CHECK_TIMEOUT_MS });
  try {
    await fetchHtml(url, { timeoutMs: LINK_CHECK_TIMEOUT_MS });
    return true;
  } catch {
    return false;
  }
}

/** Runs `task` over `items`, at most `limit` at a time, keeping the order of the results. */
async function mapLimited<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await task(items[i]!);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Cleans the research result and records its sources: canonical urls only, duplicates and rejected
 * pages dropped, dead links dropped, survivors inserted as proposed (or reused if already in the
 * library). Returns the research with only the survivors, urls in canonical form.
 */
export async function processResearch(
  db: Db,
  subject: string,
  research: ProgramResearch,
  checkLink: NonNullable<DraftDeps["checkLink"]>,
): Promise<{ research: ProgramResearch; report: ResearchReport }> {
  const report: ResearchReport = {
    proposed: 0,
    alreadyInLibrary: 0,
    rejectedSkipped: 0,
    deadLinks: 0,
    invalid: 0,
  };
  const seen = new Set<string>();
  const candidates: { url: string; source: ProgramResearch["sources"][number] }[] = [];
  for (const source of research.sources.slice(0, MAX_RESEARCH_SOURCES)) {
    const url = canonicalLibraryUrl(source.url);
    if (!url) {
      report.invalid += 1;
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    candidates.push({ url, source });
  }

  const existing = candidates.length
    ? await db
        .select({ url: librarySources.url, status: librarySources.status })
        .from(librarySources)
        .where(
          inArray(
            librarySources.url,
            candidates.map((c) => c.url),
          ),
        )
    : [];
  const statusOf = new Map(existing.map((e) => [e.url, e.status]));

  const checked = await mapLimited(candidates, LINK_CHECK_CONCURRENCY, async (c) => {
    const status = statusOf.get(c.url);
    if (status === "rejected" || status === "archived")
      return { c, keep: false as const, why: "rejected" as const };
    if (status) return { c, keep: true as const, why: "existing" as const };
    const live = await checkLink(c.url, libraryUrlInfo(c.url)?.kind ?? "article");
    return live
      ? { c, keep: true as const, why: "new" as const }
      : { c, keep: false as const, why: "dead" as const };
  });

  const survivors: ProgramResearch["sources"] = [];
  for (const result of checked) {
    if (!result.keep) {
      if (result.why === "rejected") report.rejectedSkipped += 1;
      else report.deadLinks += 1;
      continue;
    }
    if (result.why === "existing") {
      report.alreadyInLibrary += 1;
    } else {
      const { source } = result.c;
      const subjects = normalizeSubjects([subject, ...source.subjects]).slice(0, MAX_SUBJECTS);
      const outcome = await proposeResearchSource({
        url: result.c.url,
        title: source.title,
        subjects,
        note: source.covers,
      });
      if (outcome?.created) report.proposed += 1;
      else report.alreadyInLibrary += 1;
    }
    survivors.push({ ...result.c.source, url: result.c.url });
  }
  return { research: { ...research, sources: survivors }, report };
}

/**
 * Job handler: research (when enabled and not already done), then the draft. Retryable CLI errors
 * rethrow so pg-boss retries; anything else marks the draft failed with a readable message.
 */
export async function runDraft(
  draftId: string,
  info: JobAttemptInfo = { lastAttempt: true },
  deps: DraftDeps = {},
): Promise<void> {
  const db = deps.db ?? defaultDb;
  const [row] = await db.select().from(programDrafts).where(eq(programDrafts.id, draftId));
  if (!row || !RUNNING.includes(row.status)) return;

  const log = callRecorder();
  const calls = callDeps(deps, log.record);
  const flushCalls = () => mergeVersions(db, draftId, { calls: log.calls });
  try {
    let research = row.research;
    if (row.researchEnabled && !research) {
      if (!(await setStatus(db, draftId, RUNNING, { status: "researching", error: null }))) return;
      const result = await callResearch(
        { subject: row.subject, depth: row.depth, intake: row.intake },
        calls,
      );
      const cleaned = await processResearch(
        db,
        row.subject,
        result.research,
        deps.checkLink ?? defaultCheckLink,
      );
      research = cleaned.research;
      await db
        .update(programDrafts)
        .set({ research, updatedAt: new Date() })
        .where(eq(programDrafts.id, draftId));
      await mergeVersions(db, draftId, {
        research: result.promptVersion,
        researchReport: cleaned.report,
      });
    }

    if (!(await setStatus(db, draftId, RUNNING, { status: "drafting", error: null }))) return;
    const library = await approvedForSubject(db, row.subject);
    const researchUrls = (research?.sources ?? []).map((s) => s.url);
    const result = await callDraft(
      {
        subject: row.subject,
        depth: row.depth,
        intake: row.intake,
        research,
        // A page that is already approved shows once, in the library list.
        library,
        existingTitles: await existingProgramTitles(db),
        check: {
          depth: row.depth,
          libraryIds: library.map((l) => l.id),
          researchUrls,
          curriculumUrls: (research?.curricula ?? []).map((c) => c.url),
        },
      },
      calls,
    );
    await flushCalls();
    const stored = await setStatus(db, draftId, ["drafting"], {
      status: "ready",
      draft: result.draft,
      error: null,
    });
    if (stored) await mergeVersions(db, draftId, { draft: result.promptVersion });
  } catch (error) {
    await flushCalls().catch(() => undefined);
    await handleJobFailure(`program draft ${draftId}`, error, info, {
      fail: async (message) => {
        await setStatus(db, draftId, RUNNING, { status: "failed", error: message });
      },
      note: async (message) => {
        await setStatus(db, draftId, RUNNING, { error: message });
      },
    });
  }
}

// ─── Job: redraft one course ─────────────────────────────────────────────────

async function setRedraft(
  db: Db,
  draftId: string,
  index: number,
  patch: (Pick<DraftRedraft, "status"> & { error?: string }) | null,
) {
  await db.transaction(async (tx) => {
    const row = await lockRow(tx, draftId);
    const others = row.redrafts.filter((r) => r.index !== index);
    const current = row.redrafts.find((r) => r.index === index);
    const redrafts = patch ? [...others, { ...current, index, ...patch }] : others;
    await tx
      .update(programDrafts)
      .set({ redrafts, updatedAt: new Date() })
      .where(eq(programDrafts.id, draftId));
  });
}

/** Job handler: replace one course of the draft, keeping its position and everything else. */
export async function runRedraft(
  draftId: string,
  index: number,
  instruction?: string,
  info: JobAttemptInfo = { lastAttempt: true },
  deps: DraftDeps = {},
): Promise<void> {
  const db = deps.db ?? defaultDb;
  const [row] = await db.select().from(programDrafts).where(eq(programDrafts.id, draftId));
  if (!row || row.status !== "ready" || !row.draft) return;
  if (!row.redrafts.some((r) => r.index === index && r.status === "running")) return;

  const log = callRecorder();
  try {
    const library = await approvedForSubject(db, row.subject);
    const result = await callRedraft(
      {
        subject: row.subject,
        depth: row.depth,
        intake: row.intake,
        draft: row.draft,
        index,
        instruction,
        research: row.research,
        library,
        check: {
          libraryIds: library.map((l) => l.id),
          researchUrls: (row.research?.sources ?? []).map((s) => s.url),
        },
      },
      callDeps(deps, log.record),
    );
    await db.transaction(async (tx) => {
      // Re-read under the lock: the owner may have saved edits while the call ran.
      const fresh = await lockRow(tx, draftId);
      if (fresh.status !== "ready" || !fresh.draft) return;
      if (index >= fresh.draft.courses.length) {
        throw new ServiceError("The draft changed while this course was redrafted.");
      }
      const courses = fresh.draft.courses.map((c, i) => (i === index ? result.course : c));
      await tx
        .update(programDrafts)
        .set({
          draft: { ...fresh.draft, courses },
          redrafts: fresh.redrafts.filter((r) => r.index !== index),
          updatedAt: new Date(),
        })
        .where(eq(programDrafts.id, draftId));
    });
    await mergeVersions(db, draftId, { redraft: result.promptVersion, redraftCalls: log.calls });
  } catch (error) {
    await handleJobFailure(`course redraft ${draftId}/${index}`, error, info, {
      fail: (message) => setRedraft(db, draftId, index, { status: "failed", error: message }),
      note: async () => undefined,
    });
  }
}

// ─── Lists for Learn and Today ───────────────────────────────────────────────

export type OpenDraft = {
  id: string;
  subject: string;
  /** The drafted program title once there is a draft; null while it is still being made. */
  title: string | null;
  status: DraftStatus;
  stageLabel: string | null;
  error: string | null;
  updatedAt: Date;
};

/** Drafts the owner still has to look at: running, ready or failed. Newest first. */
export async function listOpenDrafts(deps: DraftDeps = {}): Promise<OpenDraft[]> {
  const db = deps.db ?? defaultDb;
  const rows = await db
    .select({
      id: programDrafts.id,
      subject: programDrafts.subject,
      draft: programDrafts.draft,
      status: programDrafts.status,
      error: programDrafts.error,
      updatedAt: programDrafts.updatedAt,
    })
    .from(programDrafts)
    .where(inArray(programDrafts.status, ["queued", "researching", "drafting", "ready", "failed"]))
    .orderBy(desc(programDrafts.updatedAt));
  return rows.map((r) => ({
    id: r.id,
    subject: r.subject,
    title: r.draft?.title ?? null,
    status: r.status,
    stageLabel: STAGE_LABELS[r.status] ?? null,
    error: r.error,
    updatedAt: r.updatedAt,
  }));
}

// ─── Startup sweep ───────────────────────────────────────────────────────────

/**
 * A restarted worker cannot still be running a draft job. Marks drafts caught mid-call, and queued
 * drafts whose job is gone, failed ("Interrupted; try again"), and does the same for redrafts left
 * running. `waiting` holds the ids that still have a waiting job; those are left alone. Called by
 * the startup sweep after it cancels the active jobs.
 */
export async function failInterruptedDrafts(
  db: Db,
  waiting: { drafts: ReadonlySet<string>; redrafts: ReadonlySet<string> } = {
    drafts: new Set(),
    redrafts: new Set(),
  },
  /** Tests only: touch just these draft ids (the development database is shared). */
  onlyIds?: string[],
): Promise<number> {
  let count = 0;
  const scope = onlyIds ? inArray(programDrafts.id, onlyIds) : undefined;
  const stuck = await db
    .select({ id: programDrafts.id, status: programDrafts.status })
    .from(programDrafts)
    .where(and(inArray(programDrafts.status, ["queued", "researching", "drafting"]), scope));
  for (const row of stuck) {
    // A queued draft with a job still waiting will simply start; everything else lost its job.
    if (row.status === "queued" && waiting.drafts.has(row.id)) continue;
    await db
      .update(programDrafts)
      .set({ status: "failed", error: INTERRUPTED, updatedAt: new Date() })
      .where(eq(programDrafts.id, row.id));
    count += 1;
  }
  const withRedrafts = await db
    .select({ id: programDrafts.id, redrafts: programDrafts.redrafts })
    .from(programDrafts)
    .where(and(sql`${programDrafts.redrafts} @> '[{"status":"running"}]'::jsonb`, scope));
  for (const row of withRedrafts) {
    if (waiting.redrafts.has(row.id)) continue;
    await db
      .update(programDrafts)
      .set({
        redrafts: row.redrafts.map((r) =>
          r.status === "running" ? { ...r, status: "failed" as const, error: INTERRUPTED } : r,
        ),
        updatedAt: new Date(),
      })
      .where(eq(programDrafts.id, row.id));
    count += 1;
  }
  return count;
}
