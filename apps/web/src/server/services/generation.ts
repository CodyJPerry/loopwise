// Service layer: generation.
// Starts generation (concept map -> learning path, chained), generates module quizzes on demand,
// runs the queued jobs with status bookkeeping, and reads the results for the UI.
//
// Job failure policy: usage-limit, overload and timeout errors from the CLI are rethrown so
// pg-boss retries the job with exponential backoff; everything else (validation failed twice,
// CLI missing, not logged in) marks the topic or module failed with a learner-readable message.
import { and, asc, count, desc, eq, inArray, notInArray } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  activities,
  conceptEdges,
  concepts,
  conceptSources,
  learningPaths,
  learningTopics,
  moduleLessons,
  misconceptions,
  moduleConcepts,
  pathModules,
  sourceChunks,
  sources,
  assessments,
  practiceSets,
  studyGuides,
} from "@/server/db/schema";
import { initialPracticeActivities } from "@/server/db/scopes";
import {
  runAssessment,
  runLessons,
  runPracticeSet,
  runStudyGuide,
  type ModuleStageDeps,
} from "@/server/generation/module-stages";
import { ServiceError } from "@/server/errors";
import {
  ATTEMPTS_EXIST_MESSAGE,
  countModuleAttempts,
  countTopicAttempts,
} from "@/server/generation/persist";
import {
  runConceptMap,
  runLearningPath,
  runQuiz,
  type StageDeps,
} from "@/server/generation/stages";
import { enqueue } from "@/server/jobs/boss";
import {
  CONCEPT_MAP_CALLS,
  generationJobOptions,
  SINGLE_STAGE_CALLS,
} from "@/server/jobs/generation-jobs";
import { QUEUES } from "@/server/jobs/queues";
import { getGenerationClient } from "@/server/llm/client";
import { LlmError } from "@/server/llm/errors";
import { GenerationValidationError } from "@/server/llm/generate";
import type { ModuleState } from "@/server/progress/rules";
import { getPathModuleStates, requireModuleUnlocked } from "./module-progress";

export type QuizStatus = (typeof pathModules.$inferSelect)["quizStatus"];
export type GenerationStatus = (typeof learningTopics.$inferSelect)["generationStatus"];
export type ArtifactStatus = (typeof studyGuides.$inferSelect)["status"];

const IN_FLIGHT_SOURCE_STATUSES = ["pending", "fetching", "chunking"] as const;
const RUNNING_STATUSES: GenerationStatus[] = ["mapping", "pathing"];

const uuid = z.uuid();
function requireUuid(id: string, what: string): void {
  if (!uuid.safeParse(id).success)
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
}

// Retry policy and expiry live in jobs/generation-jobs.ts so every generation queue shares them.
const jobOptions = generationJobOptions;

// ─── Start generation ────────────────────────────────────────────────────────

/**
 * Generates the concept map, then (chained by the worker) the learning path. Refused while a run
 * is in flight, while sources are still being read, and once any quiz attempt exists.
 */
export async function startGeneration(
  topicId: string,
  db: Db = defaultDb,
): Promise<{ status: GenerationStatus }> {
  requireUuid(topicId, "topic");
  const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
  if (!topic) throw new ServiceError("That topic does not exist.", "not_found");
  if (RUNNING_STATUSES.includes(topic.generationStatus)) {
    throw new ServiceError("Generation is already running for this topic.", "conflict");
  }
  if ((await countTopicAttempts(db, topicId)) > 0) {
    throw new ServiceError(ATTEMPTS_EXIST_MESSAGE, "conflict");
  }

  const sourceCounts = await db
    .select({ status: sources.status, total: count() })
    .from(sources)
    .where(eq(sources.topicId, topicId))
    .groupBy(sources.status);
  const countOf = (statuses: readonly string[]) =>
    sourceCounts.filter((s) => statuses.includes(s.status)).reduce((n, s) => n + s.total, 0);
  if (countOf(IN_FLIGHT_SOURCE_STATUSES) > 0) {
    throw new ServiceError(
      "Some sources are still being read. Generate once they have finished.",
      "conflict",
    );
  }
  if (countOf(["ready"]) === 0) {
    throw new ServiceError(
      "Add at least one source and wait for it to be ready before generating.",
    );
  }

  // Conditional update so two quick clicks cannot start two runs.
  const claimed = await db
    .update(learningTopics)
    .set({ generationStatus: "mapping", generationError: null })
    .where(
      and(
        eq(learningTopics.id, topicId),
        notInArray(learningTopics.generationStatus, RUNNING_STATUSES),
      ),
    )
    .returning({ id: learningTopics.id });
  if (claimed.length === 0) {
    throw new ServiceError("Generation is already running for this topic.", "conflict");
  }

  try {
    await enqueue(QUEUES.generateConceptMap, { topicId }, jobOptions(CONCEPT_MAP_CALLS));
  } catch (error) {
    console.error("[generation] could not enqueue generate-concept-map:", error);
    await setTopicStatus(db, topicId, topic.generationStatus, topic.generationError);
    throw new ServiceError(
      "The background worker is not reachable, so generation could not be queued. Check that the app is running with pnpm dev.",
      "unavailable",
    );
  }
  return { status: "mapping" };
}

/**
 * Queues quiz generation for a module (lazily, when the learner opens it). Idempotent: returns the
 * current state when a quiz is already ready or being generated. `regenerate` replaces a ready quiz
 * that has no answers yet.
 */
export async function generateModuleQuiz(
  moduleId: string,
  options: { regenerate?: boolean } = {},
  db: Db = defaultDb,
): Promise<{ status: QuizStatus }> {
  requireUuid(moduleId, "module");
  const [mod] = await db
    .select({
      id: pathModules.id,
      quizStatus: pathModules.quizStatus,
      quizError: pathModules.quizError,
    })
    .from(pathModules)
    .where(eq(pathModules.id, moduleId));
  if (!mod) throw new ServiceError("That module does not exist.", "not_found");
  await requireModuleUnlocked(moduleId, db);

  if (mod.quizStatus === "generating") return { status: "generating" };
  if (mod.quizStatus === "ready" && !options.regenerate) return { status: "ready" };
  if (options.regenerate && (await countModuleAttempts(db, moduleId)) > 0) {
    throw new ServiceError(
      "This module already has answers, so its quiz cannot be replaced.",
      "conflict",
    );
  }

  const claimed = await db
    .update(pathModules)
    .set({ quizStatus: "generating", quizError: null })
    .where(and(eq(pathModules.id, moduleId), notInArray(pathModules.quizStatus, ["generating"])))
    .returning({ id: pathModules.id });
  if (claimed.length === 0) return { status: "generating" };

  try {
    await enqueue(QUEUES.generateQuiz, { moduleId }, jobOptions(SINGLE_STAGE_CALLS));
  } catch (error) {
    console.error("[generation] could not enqueue generate-quiz:", error);
    await db
      .update(pathModules)
      .set({ quizStatus: mod.quizStatus, quizError: mod.quizError })
      .where(eq(pathModules.id, moduleId));
    throw new ServiceError(
      "The background worker is not reachable, so the quiz could not be queued. Check that the app is running with pnpm dev.",
      "unavailable",
    );
  }
  return { status: "generating" };
}

// ─── Job processing (called by the worker handlers) ──────────────────────────

export type JobAttemptInfo = {
  /** True when pg-boss will not retry this job again if it throws. */
  lastAttempt: boolean;
};

export type FailureHooks = {
  /** Permanent failure: record the learner-facing message. */
  fail: (message: string) => Promise<void>;
  /** Transient failure that will be retried: leave a note for the UI. */
  note: (message: string) => Promise<void>;
};

const GENERIC_JOB_FAILURE = "Generation failed unexpectedly. The worker log has the details.";

/** Learner-facing text for a job failure. */
export function failureMessage(error: unknown, lastAttempt: boolean): string {
  if (error instanceof LlmError) {
    if (error.retryable && lastAttempt) {
      return `${error.learnerMessage.split(".")[0]}. Automatic retries ran out; try again later.`;
    }
    return error.learnerMessage;
  }
  if (error instanceof GenerationValidationError) return error.learnerMessage;
  if (error instanceof ServiceError) return error.message;
  return GENERIC_JOB_FAILURE;
}

/** Rethrows (so pg-boss retries) only for transient CLI errors with retries left. */
export async function handleJobFailure(
  label: string,
  error: unknown,
  info: JobAttemptInfo,
  hooks: FailureHooks,
): Promise<void> {
  // A shutdown interruption is never the job's fault: keep the row generating even on the last
  // attempt, so the next worker's startup sweep re-queues it instead of the learner seeing a
  // failure.
  const interrupted = error instanceof LlmError && error.kind === "interrupted";
  const message = failureMessage(error, info.lastAttempt && !interrupted);
  if (error instanceof LlmError && error.retryable && (!info.lastAttempt || interrupted)) {
    console.warn(`[generation] ${label}: ${error.message}; pg-boss will retry`);
    await hooks.note(message);
    throw error;
  }
  console.error(`[generation] ${label} failed:`, error);
  await hooks.fail(message);
}

async function setTopicStatus(
  db: Db,
  topicId: string,
  status: GenerationStatus,
  error: string | null,
) {
  await db
    .update(learningTopics)
    .set({ generationStatus: status, generationError: error })
    .where(eq(learningTopics.id, topicId));
}

function stageDeps(db: Db): StageDeps {
  return { db, client: getGenerationClient() };
}

export async function processConceptMapJob(
  topicId: string,
  info: JobAttemptInfo,
  deps: StageDeps = stageDeps(defaultDb),
): Promise<void> {
  const { db } = deps;
  try {
    await setTopicStatus(db, topicId, "mapping", null);
    const result = await runConceptMap(topicId, deps);
    console.log(
      `[generation] concept map for ${topicId}: ${result.conceptCount} concepts (${result.passes})`,
    );
    await setTopicStatus(db, topicId, "pathing", null);
  } catch (error) {
    await handleJobFailure(`concept map ${topicId}`, error, info, {
      fail: (message) => setTopicStatus(db, topicId, "failed", message),
      note: (message) => setTopicStatus(db, topicId, "mapping", message),
    });
    return;
  }

  try {
    await enqueue(QUEUES.generateLearningPath, { topicId }, jobOptions(SINGLE_STAGE_CALLS));
  } catch (error) {
    console.error("[generation] could not enqueue generate-learning-path:", error);
    await setTopicStatus(
      db,
      topicId,
      "failed",
      "The learning path could not be queued. Try generating again.",
    );
  }
}

export async function processLearningPathJob(
  topicId: string,
  info: JobAttemptInfo,
  deps: StageDeps = stageDeps(defaultDb),
): Promise<void> {
  const { db } = deps;
  try {
    await setTopicStatus(db, topicId, "pathing", null);
    const result = await runLearningPath(topicId, deps);
    console.log(`[generation] learning path for ${topicId}: ${result.moduleCount} modules`);
    await setTopicStatus(db, topicId, "ready", null);
  } catch (error) {
    await handleJobFailure(`learning path ${topicId}`, error, info, {
      fail: (message) => setTopicStatus(db, topicId, "failed", message),
      note: (message) => setTopicStatus(db, topicId, "pathing", message),
    });
  }
}

export async function processQuizJob(
  moduleId: string,
  info: JobAttemptInfo,
  deps: StageDeps = stageDeps(defaultDb),
): Promise<void> {
  const { db } = deps;
  const setModule = (quizStatus: QuizStatus, quizError: string | null) =>
    db
      .update(pathModules)
      .set({ quizStatus, quizError })
      .where(eq(pathModules.id, moduleId))
      .then(() => {});
  try {
    await setModule("generating", null);
    const result = await runQuiz(moduleId, deps); // marks the module ready in its transaction
    console.log(`[generation] quiz for module ${moduleId}: ${result.itemCount} items`);
  } catch (error) {
    await handleJobFailure(`quiz ${moduleId}`, error, info, {
      fail: (message) => setModule("failed", message),
      note: (message) => setModule("generating", message),
    });
  }
}

// ─── Mastery-gate stages: study guide, assessment, targeted practice ─────────

function moduleStageDeps(db: Db): ModuleStageDeps {
  return { db, client: getGenerationClient(), clock: () => new Date() };
}

/** Study guide for one module. The service created the row in status generating. */
export async function processStudyGuideJob(
  moduleId: string,
  info: JobAttemptInfo,
  deps: ModuleStageDeps = moduleStageDeps(defaultDb),
): Promise<void> {
  const { db } = deps;
  // Only a guide still generating may be marked failed or noted: a late job must never turn a
  // ready guide into a failed one.
  const setGuide = (status: "generating" | "failed", error: string | null) =>
    db
      .insert(studyGuides)
      .values({ moduleId, status, error })
      .onConflictDoUpdate({
        target: studyGuides.moduleId,
        set: { status, error },
        setWhere: eq(studyGuides.status, "generating"),
      })
      .then(() => {});
  try {
    const result = await runStudyGuide(moduleId, deps); // marks the guide ready
    if ("skipped" in result) {
      console.log(`[generation] study guide for module ${moduleId}: skipped (${result.status})`);
      return;
    }
    console.log(
      `[generation] study guide for module ${moduleId}: ${result.conceptCount} concepts, ${result.keyTermCount} key terms`,
    );
  } catch (error) {
    await handleJobFailure(`study guide ${moduleId}`, error, info, {
      fail: (message) => setGuide("failed", message),
      note: (message) => setGuide("generating", message),
    });
  }
}

/** Lessons for one module. ensureLessons created the row in status generating. */
export async function processLessonsJob(
  moduleId: string,
  info: JobAttemptInfo,
  deps: ModuleStageDeps = moduleStageDeps(defaultDb),
): Promise<void> {
  const { db } = deps;
  // Only lessons still generating may be marked failed or noted: a late job must never turn
  // ready lessons into failed ones.
  const setLessons = (status: "generating" | "failed", error: string | null) =>
    db
      .insert(moduleLessons)
      .values({ moduleId, status, error })
      .onConflictDoUpdate({
        target: moduleLessons.moduleId,
        set: { status, error },
        setWhere: eq(moduleLessons.status, "generating"),
      })
      .then(() => {});
  try {
    const result = await runLessons(moduleId, deps); // marks the lessons ready
    if ("skipped" in result) {
      console.log(`[generation] lessons for module ${moduleId}: skipped (${result.status})`);
      return;
    }
    console.log(
      `[generation] lessons for module ${moduleId}: ${result.lessonCount} lessons, ${result.sectionCount} sections`,
    );
  } catch (error) {
    await handleJobFailure(`lessons ${moduleId}`, error, info, {
      fail: (message) => setLessons("failed", message),
      note: (message) => setLessons("generating", message),
    });
  }
}

/**
 * Questions for one assessment attempt. Success moves it to in_progress (persistAssessment);
 * failure moves it to failed with a learner-readable error, which also frees the module's
 * one-active-assessment slot so the learner can start again.
 */
export async function processAssessmentJob(
  assessmentId: string,
  info: JobAttemptInfo,
  deps: ModuleStageDeps = moduleStageDeps(defaultDb),
): Promise<void> {
  const { db } = deps;
  const setAssessment = (status: "generating" | "failed", error: string | null) =>
    db
      .update(assessments)
      .set({ status, error })
      // Never touch an assessment that already moved on (in progress or submitted).
      .where(and(eq(assessments.id, assessmentId), eq(assessments.status, "generating")))
      .then(() => {});
  try {
    const result = await runAssessment(assessmentId, deps);
    console.log(`[generation] assessment ${assessmentId}: ${result.itemCount} items`);
  } catch (error) {
    await handleJobFailure(`assessment ${assessmentId}`, error, info, {
      fail: (message) => setAssessment("failed", message),
      note: (message) => setAssessment("generating", message),
    });
  }
}

/** Items for one targeted or prescription practice set. */
export async function processPracticeSetJob(
  practiceSetId: string,
  info: JobAttemptInfo,
  deps: ModuleStageDeps = moduleStageDeps(defaultDb),
): Promise<void> {
  const { db } = deps;
  // Never touch a set that already moved on (ready, or failed by an earlier run).
  const setPracticeSet = (status: "generating" | "failed", error: string | null) =>
    db
      .update(practiceSets)
      .set({ status, error })
      .where(and(eq(practiceSets.id, practiceSetId), eq(practiceSets.status, "generating")))
      .then(() => {});
  try {
    const result = await runPracticeSet(practiceSetId, deps); // marks the set ready
    if ("skipped" in result) {
      console.log(`[generation] practice set ${practiceSetId}: skipped (${result.status})`);
      return;
    }
    console.log(`[generation] practice set ${practiceSetId}: ${result.itemCount} items`);
  } catch (error) {
    await handleJobFailure(`practice set ${practiceSetId}`, error, info, {
      fail: (message) => setPracticeSet("failed", message),
      note: (message) => setPracticeSet("generating", message),
    });
  }
}

// ─── Read models for the UI ──────────────────────────────────────────────────

export type Citation = { chunkId: string; sourceId: string; position: number; label: string };

export type ConceptView = {
  id: string;
  slug: string;
  name: string;
  summary: string;
  difficulty: number;
  beyondSource: boolean;
  citations: Citation[];
  misconceptions: { statement: string; correction: string; citation: Citation | null }[];
  /** Slugs of the concepts to learn first. */
  prerequisites: string[];
};

export type ConceptMapView = {
  topicId: string;
  /** In prerequisite order: every concept comes after all of its prerequisites. */
  concepts: ConceptView[];
  edges: { from: string; to: string; kind: (typeof conceptEdges.$inferSelect)["kind"] }[];
};

/**
 * Topological order over prerequisite edges (Kahn's algorithm). Ties, and any concept caught in
 * a cycle (validation prevents that), fall back to difficulty then name, so the order is stable.
 */
export function prerequisiteOrder<T extends { slug: string; difficulty: number; name: string }>(
  items: readonly T[],
  edges: readonly { from: string; to: string; kind: string }[],
): T[] {
  const bySlug = new Map(items.map((c) => [c.slug, c]));
  const indegree = new Map(items.map((c) => [c.slug, 0]));
  const next = new Map<string, string[]>();
  for (const e of edges) {
    if (e.kind !== "prerequisite" || !bySlug.has(e.from) || !bySlug.has(e.to)) continue;
    indegree.set(e.to, (indegree.get(e.to) ?? 0) + 1);
    next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
  }
  const compare = (a: T, b: T) => a.difficulty - b.difficulty || a.name.localeCompare(b.name);
  const ready = items.filter((c) => indegree.get(c.slug) === 0);
  const ordered: T[] = [];
  while (ready.length) {
    ready.sort(compare);
    const current = ready.shift()!;
    ordered.push(current);
    for (const slug of next.get(current.slug) ?? []) {
      const remaining = indegree.get(slug)! - 1;
      indegree.set(slug, remaining);
      if (remaining === 0) ready.push(bySlug.get(slug)!);
    }
  }
  const placed = new Set(ordered.map((c) => c.slug));
  return [...ordered, ...items.filter((c) => !placed.has(c.slug)).toSorted(compare)];
}

export async function citationLookup(
  db: Db,
  chunkIds: string[],
): Promise<Map<string, Omit<Citation, "chunkId">>> {
  if (chunkIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: sourceChunks.id,
      sourceId: sourceChunks.sourceId,
      position: sourceChunks.position,
      label: sourceChunks.anchorLabel,
    })
    .from(sourceChunks)
    .where(inArray(sourceChunks.id, [...new Set(chunkIds)]));
  return new Map(
    rows.map((r) => [r.id, { sourceId: r.sourceId, position: r.position, label: r.label }]),
  );
}

export async function getConceptMap(topicId: string, db: Db = defaultDb): Promise<ConceptMapView> {
  requireUuid(topicId, "topic");
  const conceptRows = await db.select().from(concepts).where(eq(concepts.topicId, topicId));
  if (conceptRows.length === 0) return { topicId, concepts: [], edges: [] };

  const ids = conceptRows.map((c) => c.id);
  const slugById = new Map(conceptRows.map((c) => [c.id, c.slug]));
  const [citationRows, misconceptionRows, edgeRows] = await Promise.all([
    db.select().from(conceptSources).where(inArray(conceptSources.conceptId, ids)),
    db.select().from(misconceptions).where(inArray(misconceptions.conceptId, ids)),
    db.select().from(conceptEdges).where(inArray(conceptEdges.fromConceptId, ids)),
  ]);
  const lookup = await citationLookup(db, [
    ...citationRows.map((r) => r.chunkId),
    ...misconceptionRows.flatMap((m) => (m.chunkId ? [m.chunkId] : [])),
  ]);
  const toCitation = (chunkId: string): Citation | null => {
    const found = lookup.get(chunkId);
    return found ? { chunkId, ...found } : null;
  };
  const byPosition = (a: Citation, b: Citation) =>
    a.sourceId.localeCompare(b.sourceId) || a.position - b.position;

  const edges = edgeRows.map((e) => ({
    from: slugById.get(e.fromConceptId)!,
    to: slugById.get(e.toConceptId)!,
    kind: e.kind,
  }));
  const views: ConceptView[] = conceptRows.map((c) => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    summary: c.summary,
    difficulty: c.difficulty,
    beyondSource: c.beyondSource,
    citations: citationRows
      .filter((r) => r.conceptId === c.id)
      .map((r) => toCitation(r.chunkId))
      .filter((x) => x !== null)
      .toSorted(byPosition),
    misconceptions: misconceptionRows
      .filter((m) => m.conceptId === c.id)
      .map((m) => ({
        statement: m.statement,
        correction: m.correction,
        citation: m.chunkId ? toCitation(m.chunkId) : null,
      })),
    prerequisites: edges
      .filter((e) => e.kind === "prerequisite" && e.to === c.slug)
      .map((e) => e.from),
  }));
  return { topicId, concepts: prerequisiteOrder(views, edges), edges };
}

export type ModuleView = {
  id: string;
  position: number;
  title: string;
  goal: string;
  concepts: { id: string; slug: string; name: string }[];
  quizStatus: QuizStatus;
  quizError: string | null;
  itemCount: number;
  /** Mastery gate: only module 1 starts open; see progress/rules.ts. */
  state: ModuleState;
  /** Plain-language reasons a module is locked (empty when open or mastered). */
  reasons: string[];
  masteredAt: Date | null;
};

export type LearningPathView = { topicId: string; pathId: string | null; modules: ModuleView[] };

export async function getLearningPath(
  topicId: string,
  db: Db = defaultDb,
): Promise<LearningPathView> {
  requireUuid(topicId, "topic");
  const [path] = await db
    .select({ id: learningPaths.id })
    .from(learningPaths)
    .where(eq(learningPaths.topicId, topicId))
    .orderBy(desc(learningPaths.version))
    .limit(1);
  if (!path) return { topicId, pathId: null, modules: [] };

  const modules = await db
    .select()
    .from(pathModules)
    .where(eq(pathModules.pathId, path.id))
    .orderBy(asc(pathModules.position));
  const moduleIds = modules.map((m) => m.id);
  const [conceptRows, itemCounts] = moduleIds.length
    ? await Promise.all([
        db
          .select({
            moduleId: moduleConcepts.moduleId,
            id: concepts.id,
            slug: concepts.slug,
            name: concepts.name,
            difficulty: concepts.difficulty,
          })
          .from(moduleConcepts)
          .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
          .where(inArray(moduleConcepts.moduleId, moduleIds)),
        db
          .select({ moduleId: activities.moduleId, total: count() })
          .from(activities)
          // Initial practice quiz only: practice sets and assessments have their own counts.
          .where(and(inArray(activities.moduleId, moduleIds), initialPracticeActivities()))
          .groupBy(activities.moduleId),
      ])
    : [[], []];
  const countByModule = new Map(itemCounts.map((c) => [c.moduleId, c.total]));
  const gateStates = await getPathModuleStates(db, path.id);

  return {
    topicId,
    pathId: path.id,
    modules: modules.map((m) => ({
      id: m.id,
      position: m.position,
      title: m.title,
      goal: m.goal,
      concepts: conceptRows
        .filter((c) => c.moduleId === m.id)
        .toSorted((a, b) => a.difficulty - b.difficulty || a.name.localeCompare(b.name))
        .map(({ id, slug, name }) => ({ id, slug, name })),
      quizStatus: m.quizStatus,
      quizError: m.quizError,
      itemCount: countByModule.get(m.id) ?? 0,
      state: gateStates.get(m.id)?.state ?? "locked",
      reasons: gateStates.get(m.id)?.reasons ?? [],
      masteredAt: m.masteredAt,
    })),
  };
}
