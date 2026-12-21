// Topic-level generation stages (concept map, learning path) and the initial practice quiz. Each
// builds its prompts, runs the validate-and-retry loop and persists the result. Module stages for
// mastery gates live in module-stages.ts. Status bookkeeping and queue retries live in services.
import { asc, eq, inArray } from "drizzle-orm";
import {
  checkCodeChallenges,
  checkConceptMap,
  checkLearningPath,
  checkPredictOutputs,
  checkQuiz,
  type CodeLanguage,
  type ConceptMap,
  type Quiz,
} from "contracts";
import { getConfig } from "@/config";
import type { Db } from "@/server/db/client";
import { concepts, conceptEdges, generations } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { splitIntoSections } from "@/server/llm/chunks-block";
import {
  generateValidated,
  type AttemptRecord,
  type GenerationDeps,
  type RecordAttempt,
} from "@/server/llm/generate";
import { loadPrompt, renderPrompt } from "@/server/llm/prompts";
import type { LlmClient } from "@/server/llm/types";
import {
  buildSystemPrompt,
  conceptCountText,
  goalText,
  itemCountText,
  loadTopicContext,
  type TopicContext,
} from "./context";
import {
  checkChallengeCount,
  codeChallengeSection,
  QUIZ_CHALLENGES,
  QUIZ_COUNT_RULE,
} from "./code-prompts";
import { describeModuleConcepts, loadLessonOutline, loadModuleGenContext } from "./module-context";
import { persistConceptMap, persistLearningPath, persistQuiz } from "./persist";
import {
  checkPredictCount,
  predictOutputSection,
  QUIZ_PREDICT_RULE,
  QUIZ_PREDICTS,
} from "./predict-prompts";
import { getVerificationPool, verifyCodeChallenges, type CodeRunner } from "./verify-code";
import { verifyPredictOutputs } from "./verify-predict";

export type StageDeps = {
  db: Db;
  client: LlmClient;
  model?: string;
  /** Sandbox for verifying code challenges; defaults to the worker's lazily started pool. */
  runner?: CodeRunner;
};

/** Writes each model call to the `generations` table. */
export function dbRecorder(db: Db, topicId: string, moduleId: string | null = null): RecordAttempt {
  return async (r: AttemptRecord) => {
    await db.insert(generations).values({
      topicId,
      moduleId,
      stage: r.stage,
      promptVersion: r.promptVersion,
      model: r.model,
      inputTokens: r.usage.inputTokens,
      outputTokens: r.usage.outputTokens,
      cacheReadTokens: r.usage.cacheReadTokens,
      cacheWriteTokens: r.usage.cacheWriteTokens,
      estCostUsd: r.estCostUsd === null ? null : r.estCostUsd.toFixed(6),
      cliSessionId: r.sessionId,
      latencyMs: r.latencyMs,
      attempts: r.attempt,
      validationOk: r.validationOk,
      validationErrors: r.validationErrors,
    });
  };
}

export const modelOf = (deps: StageDeps) => deps.model ?? getConfig().models.generation;
export const versionOf = (...parts: (string | null)[]) =>
  parts.filter((p): p is string => p !== null).join("+");

/**
 * The generation `verify` hook for every quiz-shaped stage: runs code challenges and
 * predict_output programs in the worker's sandbox pool. Static checks run first, so items they
 * reject are not sent to the sandbox.
 */
export function sandboxVerifier(
  deps: { runner?: CodeRunner },
  topicLanguage: CodeLanguage | null,
): (quiz: Quiz) => Promise<string[]> {
  return async (quiz) => {
    const runner = deps.runner ?? getVerificationPool();
    return [
      ...(await verifyCodeChallenges(quiz, runner, { topicLanguage })),
      ...(await verifyPredictOutputs(quiz, runner, { topicLanguage })),
    ];
  };
}

// ─── Concept map ─────────────────────────────────────────────────────────────

const SECTION_CANDIDATE_LIMIT = 15;

function sectionScope(index: number, total: number): string {
  return [
    `This is section ${index} of ${total} of a long source; the system prompt holds only this section's chunks.`,
    `List the candidate concepts this section teaches (at most ${SECTION_CANDIDATE_LIMIT}), ignoring the overall concept count below.`,
    "A later pass merges the sections, deduplicates concepts and rebuilds edges, so add edges only between concepts of this section.",
  ].join(" ");
}

async function singlePassConceptMap(
  ctx: TopicContext,
  deps: StageDeps,
  gen: GenerationDeps,
): Promise<ConceptMap> {
  const { topic, catalog } = ctx;
  const [system, stage] = await Promise.all([
    buildSystemPrompt(catalog, { kind: "all" }),
    loadPrompt("concept-map"),
  ]);
  const { data } = await generateValidated(
    {
      stage: "concept-map",
      schemaId: "concept-map",
      system: system.text,
      prompt: renderPrompt(stage.text, {
        topic: topic.title,
        depth: topic.depth,
        goal: goalText(topic),
        scope: "The system prompt holds every chunk of the source.",
        concept_count: conceptCountText(topic.depth),
      }),
      outlineNote: ctx.outlineNote,
      promptVersion: versionOf(system.version, stage.version),
      model: modelOf(deps),
      normalize: (map) => ({ ...map, topic: topic.title, depth: topic.depth }),
      check: (map) =>
        checkConceptMap(map, [...catalog.byShortId.keys()], { enforceDepthRange: true }),
    },
    gen,
  );
  return data;
}

/** Long sources: candidates per section, then a merge pass that dedupes and rebuilds edges. */
async function twoPassConceptMap(
  ctx: TopicContext,
  deps: StageDeps,
  gen: GenerationDeps,
): Promise<ConceptMap> {
  const { topic, catalog } = ctx;
  const sectionTokens = Math.floor(getConfig().longSourceTokenThreshold / 2);
  const sections = splitIntoSections(catalog, sectionTokens);
  const stage = await loadPrompt("concept-map");
  const candidates: { section: number; map: ConceptMap }[] = [];

  for (const [i, chunks] of sections.entries()) {
    const system = await buildSystemPrompt(catalog, { kind: "subset", chunks });
    const allowed = chunks.map((c) => c.shortId);
    const { data } = await generateValidated(
      {
        stage: `concept-map-section-${i + 1}`,
        schemaId: "concept-map",
        system: system.text,
        prompt: renderPrompt(stage.text, {
          topic: topic.title,
          depth: topic.depth,
          goal: goalText(topic),
          scope: sectionScope(i + 1, sections.length),
          concept_count: `up to ${SECTION_CANDIDATE_LIMIT} candidate concepts for this section.`,
        }),
        outlineNote: ctx.outlineNote,
        promptVersion: versionOf(system.version, stage.version),
        model: modelOf(deps),
        normalize: (map) => ({ ...map, topic: topic.title, depth: topic.depth }),
        check: (map) => checkConceptMap(map, allowed),
      },
      gen,
    );
    candidates.push({ section: i + 1, map: data });
  }

  const [system, merge] = await Promise.all([
    buildSystemPrompt(catalog, { kind: "index" }),
    loadPrompt("concept-map-merge"),
  ]);
  const candidateText = candidates
    .map(
      (c) =>
        `### Section ${c.section}\n\n\`\`\`json\n${JSON.stringify(c.map.concepts)}\n\`\`\`\n\nEdges: ${JSON.stringify(c.map.edges)}`,
    )
    .join("\n\n");
  const { data } = await generateValidated(
    {
      stage: "concept-map-merge",
      schemaId: "concept-map",
      system: system.text,
      prompt: renderPrompt(merge.text, {
        topic: topic.title,
        depth: topic.depth,
        goal: goalText(topic),
        concept_count: conceptCountText(topic.depth),
        candidates: candidateText,
      }),
      outlineNote: ctx.outlineNote,
      promptVersion: versionOf(system.version, merge.version),
      model: modelOf(deps),
      normalize: (map) => ({ ...map, topic: topic.title, depth: topic.depth }),
      check: (map) =>
        checkConceptMap(map, [...catalog.byShortId.keys()], { enforceDepthRange: true }),
    },
    gen,
  );
  return data;
}

export async function runConceptMap(
  topicId: string,
  deps: StageDeps,
): Promise<{ conceptCount: number; passes: "single" | "two-pass" }> {
  const ctx = await loadTopicContext(deps.db, topicId);
  const gen = { client: deps.client, record: dbRecorder(deps.db, topicId) };
  const map = ctx.long
    ? await twoPassConceptMap(ctx, deps, gen)
    : await singlePassConceptMap(ctx, deps, gen);
  const { conceptCount } = await persistConceptMap(deps.db, topicId, map, ctx.catalog);
  return { conceptCount, passes: ctx.long ? "two-pass" : "single" };
}

// ─── Learning path ───────────────────────────────────────────────────────────

async function loadTopicConceptGraph(db: Db, topicId: string) {
  const conceptRows = await db
    .select({
      id: concepts.id,
      slug: concepts.slug,
      name: concepts.name,
      summary: concepts.summary,
      difficulty: concepts.difficulty,
    })
    .from(concepts)
    .where(eq(concepts.topicId, topicId))
    .orderBy(asc(concepts.difficulty), asc(concepts.slug));
  const slugById = new Map(conceptRows.map((c) => [c.id, c.slug]));
  const edgeRows = conceptRows.length
    ? await db
        .select({
          from: conceptEdges.fromConceptId,
          to: conceptEdges.toConceptId,
          kind: conceptEdges.kind,
        })
        .from(conceptEdges)
        .where(inArray(conceptEdges.fromConceptId, [...slugById.keys()]))
    : [];
  const edges = edgeRows.map((e) => ({
    from: slugById.get(e.from)!,
    to: slugById.get(e.to)!,
    kind: e.kind,
  }));
  return { concepts: conceptRows, edges };
}

export async function runLearningPath(
  topicId: string,
  deps: StageDeps,
): Promise<{ moduleCount: number }> {
  const ctx = await loadTopicContext(deps.db, topicId);
  const { topic, catalog } = ctx;
  const graph = await loadTopicConceptGraph(deps.db, topicId);
  if (graph.concepts.length === 0) {
    throw new ServiceError("There is no concept map to build a path from. Generate it first.");
  }
  const prerequisites = graph.edges.filter((e) => e.kind === "prerequisite");

  // Same system prompt as the concept map call (cache hit); long topics use the chunk index.
  const [system, stage] = await Promise.all([
    buildSystemPrompt(catalog, ctx.long ? { kind: "index" } : { kind: "all" }),
    loadPrompt("learning-path"),
  ]);
  const slugs = graph.concepts.map((c) => c.slug);
  const { data } = await generateValidated(
    {
      stage: "learning-path",
      schemaId: "learning-path",
      system: system.text,
      prompt: renderPrompt(stage.text, {
        topic: topic.title,
        depth: topic.depth,
        goal: goalText(topic),
        concepts: graph.concepts
          .map((c) => `${c.slug} | ${c.name} | ${c.difficulty} | ${c.summary}`)
          .join("\n"),
        prerequisites: prerequisites.length
          ? prerequisites.map((e) => `${e.from} -> ${e.to}`).join("\n")
          : "(none)",
      }),
      outlineNote: ctx.outlineNote,
      promptVersion: versionOf(system.version, stage.version),
      model: modelOf(deps),
      normalize: (path) => ({ ...path, topic: topic.title }),
      check: (path) => checkLearningPath(path, slugs, graph.edges),
    },
    { client: deps.client, record: dbRecorder(deps.db, topicId) },
  );
  return persistLearningPath(deps.db, topicId, data);
}

// ─── Quiz ────────────────────────────────────────────────────────────────────

/** The module's initial practice quiz. */
export async function runQuiz(
  moduleId: string,
  deps: StageDeps,
): Promise<{ itemCount: number; topicId: string }> {
  const mc = await loadModuleGenContext(deps.db, moduleId);
  const { topic, codeLanguage } = mc;
  const [stage, code, predict, lessonOutline] = await Promise.all([
    loadPrompt("quiz"),
    codeChallengeSection(codeLanguage, QUIZ_COUNT_RULE),
    predictOutputSection(codeLanguage, QUIZ_PREDICT_RULE),
    loadLessonOutline(deps.db, moduleId),
  ]);

  const { data } = await generateValidated(
    {
      stage: "quiz",
      schemaId: "quiz",
      system: mc.system.text,
      prompt: renderPrompt(stage.text, {
        topic: topic.title,
        depth: topic.depth,
        position: mc.mod.position,
        title: mc.mod.title,
        goal: mc.mod.goal,
        concepts: describeModuleConcepts(mc),
        item_count: itemCountText(topic.depth, mc.concepts.length),
        lessons: lessonOutline,
        code_challenges: code.text,
        predict_output: predict.text,
      }),
      outlineNote: mc.outlineNote,
      promptVersion: versionOf(mc.system.version, stage.version, code.version, predict.version),
      model: modelOf(deps),
      normalize: (quiz) => ({ ...quiz, module: mc.mod.position }),
      check: (quiz) => [
        ...checkQuiz(quiz, mc.slugs, mc.allowedChunkIds),
        ...checkQuizCoverage(quiz.items, mc.slugs),
        ...checkCodeChallenges(quiz, { topicLanguage: codeLanguage }),
        ...checkChallengeCount(quiz, codeLanguage, QUIZ_CHALLENGES),
        ...checkPredictOutputs(quiz, { topicLanguage: codeLanguage }),
        ...checkPredictCount(quiz, codeLanguage, QUIZ_PREDICTS),
      ],
      verify: sandboxVerifier(deps, codeLanguage),
    },
    { client: deps.client, record: dbRecorder(deps.db, mc.mod.topicId, moduleId) },
  );

  const { itemCount } = await persistQuiz(deps.db, moduleId, data, mc.catalog, mc.lookup);
  return { itemCount, topicId: mc.mod.topicId };
}

/** Every module concept is tested by at least one item. */
export function checkQuizCoverage(
  items: readonly { concepts: string[] }[],
  slugs: readonly string[],
): string[] {
  const covered = new Set(items.flatMap((i) => i.concepts));
  const missing = slugs.filter((s) => !covered.has(s));
  return missing.length ? [`no quiz item covers these module concepts: ${missing.join(", ")}`] : [];
}
