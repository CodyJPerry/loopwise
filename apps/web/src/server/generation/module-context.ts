// Shared inputs for every module-level stage (practice quiz, study guide, assessment, targeted
// practice): the module, its concepts with citations and misconceptions, and the system prompt.
//
// The system prompt is the same full chunk block the concept map and path calls used, and every
// stage sends the same envelope schema, so all of these calls read the topic's cached prefix.
import type { QuizItem } from "contracts";
import { and, asc, eq, isNull, ne, or } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { activities, learningPaths, lessons, moduleLessons, pathModules } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import type { CatalogChunk, ChunkCatalog } from "@/server/llm/chunks-block";
import type { LessonPayload } from "@/server/services/lessons";
import { buildSystemPrompt, loadTopicContext, type TopicContext } from "./context";
import { questionText } from "./module-checks";
import {
  loadConceptCitations,
  loadMisconceptions,
  loadModuleConcepts,
  type ConceptLookup,
} from "./persist";

export type ModuleRow = {
  id: string;
  position: number;
  title: string;
  goal: string;
  topicId: string;
};

export async function loadModule(db: Db, moduleId: string): Promise<ModuleRow> {
  const [row] = await db
    .select({
      id: pathModules.id,
      position: pathModules.position,
      title: pathModules.title,
      goal: pathModules.goal,
      topicId: learningPaths.topicId,
    })
    .from(pathModules)
    .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
    .where(eq(pathModules.id, moduleId));
  if (!row) throw new ServiceError("That module does not exist.", "not_found");
  return row;
}

type ModuleConcept = Awaited<ReturnType<typeof loadModuleConcepts>>[number];
type Citation = Awaited<ReturnType<typeof loadConceptCitations>>[number];
type MisconceptionRow = Awaited<ReturnType<typeof loadMisconceptions>>[number];

export type ModuleGenContext = TopicContext & {
  mod: ModuleRow;
  /** Module concepts, easiest first. */
  concepts: ModuleConcept[];
  citations: Citation[];
  misconceptions: MisconceptionRow[];
  system: { text: string; version: string };
  /** Short chunk ids the model may cite. */
  allowedChunkIds: string[];
  slugs: string[];
  lookup: ConceptLookup;
};

export async function loadModuleGenContext(db: Db, moduleId: string): Promise<ModuleGenContext> {
  const mod = await loadModule(db, moduleId);
  const ctx = await loadTopicContext(db, mod.topicId);
  const concepts = (await loadModuleConcepts(db, moduleId)).toSorted(
    (a, b) => a.difficulty - b.difficulty || a.slug.localeCompare(b.slug),
  );
  if (concepts.length === 0) throw new ServiceError("That module has no concepts.");
  const conceptIds = concepts.map((c) => c.id);
  const [citations, misconceptions] = await Promise.all([
    loadConceptCitations(db, conceptIds),
    loadMisconceptions(db, conceptIds),
  ]);

  // Normal topics reuse the full cached block. Long topics send only this module's chunks.
  const moduleChunks: CatalogChunk[] = [
    ...new Set([...citations.map((c) => c.chunkId), ...misconceptions.map((m) => m.chunkId)]),
  ]
    .map((id) => (id ? ctx.catalog.byUuid.get(id) : undefined))
    .filter((c) => c !== undefined);
  const system = await buildSystemPrompt(
    ctx.catalog,
    ctx.long ? { kind: "subset", chunks: moduleChunks } : { kind: "all" },
  );

  return {
    ...ctx,
    mod,
    concepts,
    citations,
    misconceptions,
    system,
    allowedChunkIds: ctx.long
      ? moduleChunks.map((c) => c.shortId)
      : [...ctx.catalog.byShortId.keys()],
    slugs: concepts.map((c) => c.slug),
    lookup: {
      conceptIdBySlug: new Map(concepts.map((c) => [c.slug, c.id])),
      difficultyBySlug: new Map(concepts.map((c) => [c.slug, c.difficulty])),
    },
  };
}

/**
 * Concept briefs for a stage prompt: slug, name, summary, cited chunks and misconceptions, with
 * chunks given as short ids so the model can cite them. Pass `only` to describe a subset.
 */
export function describeModuleConcepts(
  context: Pick<ModuleGenContext, "catalog" | "concepts" | "citations" | "misconceptions">,
  only?: ReadonlySet<string>,
): string {
  const { catalog } = context;
  const shortRef = (chunkId: string | null) => {
    const chunk = chunkId ? (catalog as ChunkCatalog).byUuid.get(chunkId) : undefined;
    return chunk ? `${chunk.shortId} (${chunk.anchorLabel})` : null;
  };
  return context.concepts
    .filter((c) => !only || only.has(c.slug))
    .map((c) => {
      const anchors = context.citations
        .filter((r) => r.conceptId === c.id)
        .map((r) => shortRef(r.chunkId))
        .filter(Boolean);
      const mistakes = context.misconceptions.filter((m) => m.conceptId === c.id);
      return [
        `### ${c.slug}: ${c.name} (difficulty ${c.difficulty})`,
        c.summary,
        `Cited chunks: ${anchors.join(", ") || "(none)"}`,
        "Misconceptions:",
        ...(mistakes.length
          ? mistakes.map((m) => {
              const ref = shortRef(m.chunkId);
              return `- Wrong: ${m.statement} Correction: ${m.correction}${ref ? ` [${ref}]` : ""}`;
            })
          : [
              "- (none recorded; write plausible wrong options from common confusions in the cited chunks)",
            ]),
      ].join("\n");
    })
    .join("\n\n");
}

/**
 * Every question the learner has already been shown in this module (its prompt, plus the program
 * for predict_output items, see questionText): the initial practice
 * quiz, every practice set and every earlier assessment attempt. `excludeAssessmentId` leaves out
 * the assessment being generated (a crashed earlier run may have left its own items behind).
 */
export async function loadSeenPrompts(
  db: Db,
  moduleId: string,
  options: { excludeAssessmentId?: string } = {},
): Promise<string[]> {
  const rows = await db
    .select({ payload: activities.payload })
    .from(activities)
    .where(
      and(
        eq(activities.moduleId, moduleId),
        options.excludeAssessmentId
          ? or(
              isNull(activities.assessmentId),
              ne(activities.assessmentId, options.excludeAssessmentId),
            )
          : undefined,
      ),
    );
  return rows
    .map((r) => r.payload as unknown as QuizItem)
    .filter((item) => typeof item.prompt === "string")
    .map(questionText);
}

/** The seen list as it goes into a prompt: numbered, long prompts trimmed. */
export function formatSeenPrompts(prompts: readonly string[], maxChars = 400): string {
  if (prompts.length === 0) return "(none yet)";
  return prompts
    .map((p, i) => {
      const flat = p.replaceAll(/\s+/g, " ").trim();
      return `${i + 1}. ${flat.length > maxChars ? `${flat.slice(0, maxChars)}...` : flat}`;
    })
    .join("\n");
}

/** Written into quiz and practice prompts when the module has no ready lessons. */
export const NO_LESSONS_OUTLINE =
  "(This module has no lessons yet. Ask about the module concepts above.)";

/**
 * The module's lesson outline for the `{{lessons}}` slot of the quiz and practice prompts: per
 * lesson its title, concepts, objectives, "clear on" points and the headings of any section
 * written beyond the source. Goes in the USER message only, so the cached system prompt is
 * unchanged. Lessons that are not ready yet give NO_LESSONS_OUTLINE.
 */
export async function loadLessonOutline(db: Db, moduleId: string): Promise<string> {
  const [status] = await db
    .select({ status: moduleLessons.status })
    .from(moduleLessons)
    .where(eq(moduleLessons.moduleId, moduleId));
  if (status?.status !== "ready") return NO_LESSONS_OUTLINE;
  const rows = await db
    .select({ position: lessons.position, title: lessons.title, payload: lessons.payload })
    .from(lessons)
    .where(eq(lessons.moduleId, moduleId))
    .orderBy(asc(lessons.position));
  if (rows.length === 0) return NO_LESSONS_OUTLINE;
  return rows
    .map(({ position, title, payload }) => {
      const lesson = payload as unknown as LessonPayload;
      const beyond = lesson.sections.filter((s) => s.beyond_source).map((s) => s.heading);
      return [
        `Lesson ${position}: ${title} (concepts: ${lesson.concept_slugs.join(", ")})`,
        `- In this lesson: ${lesson.objectives.join("; ")}`,
        `- Be sure you're clear on: ${lesson.clear_on.join("; ")}`,
        ...(beyond.length > 0
          ? [`- Sections written beyond the source: ${beyond.join("; ")}`]
          : []),
      ].join("\n");
    })
    .join("\n\n");
}
