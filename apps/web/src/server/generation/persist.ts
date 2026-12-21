// Writes validated generation output in one transaction per stage, translating short chunk ids
// (c12) to chunk uuids and concept slugs to concept uuids. Validation has already run, so an
// unknown id here is a bug and throws (rolling the transaction back).
import { and, count, eq, inArray, sql } from "drizzle-orm";
import type {
  Anchor,
  ConceptMap,
  LearningPath,
  Lessons,
  Quiz,
  QuizItem,
  StudyGuide,
} from "contracts";
import type { Db } from "@/server/db/client";
import {
  assessmentActivities,
  initialPracticeActivities,
  practiceSetActivities,
} from "@/server/db/scopes";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  conceptEdges,
  concepts,
  conceptSources,
  learningPaths,
  lessons as lessonRows,
  misconceptions,
  moduleConcepts,
  moduleLessons,
  pathModules,
  practiceSets,
  studyGuides,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { chunkUuid, type ChunkCatalog } from "@/server/llm/chunks-block";
import type { LessonPayload } from "@/server/services/lessons";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const ATTEMPTS_EXIST_MESSAGE =
  "This topic already has quiz answers. Regenerating the concept map would delete them and your mastery scores, so it is turned off for now. Create a new topic to start over with a fresh map.";

/** Number of quiz attempts recorded for any activity of the topic. */
export async function countTopicAttempts(db: Db | Tx, topicId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(attempts)
    .innerJoin(activities, eq(activities.id, attempts.activityId))
    .innerJoin(pathModules, eq(pathModules.id, activities.moduleId))
    .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
    .where(eq(learningPaths.topicId, topicId));
  return row?.total ?? 0;
}

/**
 * Attempts on the module's initial practice quiz only. Answers to practice sets or assessments
 * must not stop the initial quiz from being regenerated.
 */
export async function countModuleAttempts(db: Db | Tx, moduleId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(attempts)
    .innerJoin(activities, eq(activities.id, attempts.activityId))
    .where(and(eq(activities.moduleId, moduleId), initialPracticeActivities()));
  return row?.total ?? 0;
}

const unique = <T>(items: T[], key: (item: T) => string): T[] => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** Replaces the topic's concepts (and any learning path built on them) with `map`. */
export async function persistConceptMap(
  db: Db,
  topicId: string,
  map: ConceptMap,
  catalog: ChunkCatalog,
): Promise<{ conceptCount: number }> {
  return db.transaction(async (tx) => {
    // Re-check inside the transaction: an attempt recorded since the job started must not be lost.
    if ((await countTopicAttempts(tx, topicId)) > 0) {
      throw new ServiceError(ATTEMPTS_EXIST_MESSAGE, "conflict");
    }
    // Paths cascade to modules, module_concepts and activities; concepts cascade to
    // concept_sources, edges, misconceptions and mastery rows.
    await tx.delete(learningPaths).where(eq(learningPaths.topicId, topicId));
    await tx.delete(concepts).where(eq(concepts.topicId, topicId));

    const inserted = await tx
      .insert(concepts)
      .values(
        map.concepts.map((c) => ({
          topicId,
          slug: c.slug,
          name: c.name,
          summary: c.summary,
          difficulty: c.difficulty,
          beyondSource: c.beyond_source ?? false,
        })),
      )
      .returning({ id: concepts.id, slug: concepts.slug });
    const idBySlug = new Map(inserted.map((r) => [r.slug, r.id]));
    const conceptId = (slug: string) => {
      const id = idBySlug.get(slug);
      if (!id) throw new Error(`Unknown concept slug ${slug} while persisting`);
      return id;
    };

    const citations = unique(
      map.concepts.flatMap((c) =>
        c.anchors.map((a) => ({
          conceptId: conceptId(c.slug),
          chunkId: chunkUuid(catalog, a.chunk_id),
        })),
      ),
      (r) => `${r.conceptId}:${r.chunkId}`,
    );
    if (citations.length) await tx.insert(conceptSources).values(citations);

    const misconceptionRows = map.concepts.flatMap((c) =>
      c.misconceptions.map((m) => ({
        conceptId: conceptId(c.slug),
        statement: m.statement,
        correction: m.correction,
        chunkId: m.anchor ? chunkUuid(catalog, m.anchor.chunk_id) : null,
      })),
    );
    if (misconceptionRows.length) await tx.insert(misconceptions).values(misconceptionRows);

    const edgeRows = unique(
      map.edges.map((e) => ({
        fromConceptId: conceptId(e.from),
        toConceptId: conceptId(e.to),
        kind: e.kind,
      })),
      (r) => `${r.fromConceptId}:${r.toConceptId}:${r.kind}`,
    );
    if (edgeRows.length) await tx.insert(conceptEdges).values(edgeRows);

    return { conceptCount: inserted.length };
  });
}

/** Replaces the topic's learning path with `path` (version 1; versioning is a follow-up). */
export async function persistLearningPath(
  db: Db,
  topicId: string,
  path: LearningPath,
): Promise<{ pathId: string; moduleCount: number }> {
  return db.transaction(async (tx) => {
    if ((await countTopicAttempts(tx, topicId)) > 0) {
      throw new ServiceError(ATTEMPTS_EXIST_MESSAGE, "conflict");
    }
    await tx.delete(learningPaths).where(eq(learningPaths.topicId, topicId));

    const conceptRows = await tx
      .select({ id: concepts.id, slug: concepts.slug })
      .from(concepts)
      .where(eq(concepts.topicId, topicId));
    const idBySlug = new Map(conceptRows.map((r) => [r.slug, r.id]));

    const [pathRow] = await tx
      .insert(learningPaths)
      .values({ topicId, version: 1 })
      .returning({ id: learningPaths.id });
    if (!pathRow) throw new Error("Insert into learning_paths returned no row.");

    for (const mod of path.modules) {
      const [moduleRow] = await tx
        .insert(pathModules)
        .values({ pathId: pathRow.id, position: mod.position, title: mod.title, goal: mod.goal })
        .returning({ id: pathModules.id });
      if (!moduleRow) throw new Error("Insert into path_modules returned no row.");
      await tx.insert(moduleConcepts).values(
        mod.concepts.map((slug) => {
          const conceptId = idBySlug.get(slug);
          if (!conceptId) throw new Error(`Unknown concept slug ${slug} while persisting path`);
          return { moduleId: moduleRow.id, conceptId };
        }),
      );
    }
    return { pathId: pathRow.id, moduleCount: path.modules.length };
  });
}

/** A quiz item as stored in `activities.payload`: anchors point at chunk uuids, not short ids. */
export type StoredQuizItem = QuizItem;

/** FNV-1a: a small stable hash so the option shuffle is deterministic (and testable). */
function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Models tend to list the correct option first. Shuffle once at save time (seeded by the prompt,
 * so the same item always lands in the same order) and store that order; learner answers are
 * option indexes into the stored order.
 */
export function shuffleOptions<T>(options: readonly T[], seedText: string): T[] {
  const result = [...options];
  let seed = hashString(seedText) || 1;
  const random = () => {
    // xorshift32
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 0x100000000;
  };
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

export function toStoredItem(item: QuizItem, catalog: ChunkCatalog): StoredQuizItem {
  return {
    ...item,
    anchors: item.anchors.map((a) => ({
      chunk_id: chunkUuid(catalog, a.chunk_id),
      label: a.label,
    })),
    ...(item.options ? { options: shuffleOptions(item.options, item.prompt) } : {}),
  };
}

export type QuizItemTarget = {
  moduleId: string;
  /** Set for targeted or prescription practice sets. */
  practiceSetId?: string;
  /** Set for assessment attempts (stored with mode 'assessment'). */
  assessmentId?: string;
};

export type ConceptLookup = {
  conceptIdBySlug: ReadonlyMap<string, string>;
  difficultyBySlug: ReadonlyMap<string, number>;
};

/**
 * Inserts validated quiz items into one container (initial quiz, practice set or assessment):
 * short chunk ids become uuids, multiple-choice options are shuffled, positions run 1..n, and
 * activity_concepts links each item to its concepts. Run inside the caller's transaction.
 */
export async function insertQuizItems(
  tx: Tx,
  target: QuizItemTarget,
  items: readonly QuizItem[],
  catalog: ChunkCatalog,
  lookup: ConceptLookup,
): Promise<number> {
  for (const [index, item] of items.entries()) {
    const covered = [...new Set(item.concepts)];
    const difficulty =
      item.difficulty ?? Math.max(...covered.map((slug) => lookup.difficultyBySlug.get(slug) ?? 3));
    const [activity] = await tx
      .insert(activities)
      .values({
        moduleId: target.moduleId,
        mode: target.assessmentId ? "assessment" : "quiz",
        practiceSetId: target.practiceSetId ?? null,
        assessmentId: target.assessmentId ?? null,
        payload: toStoredItem(item, catalog) as unknown as Record<string, unknown>,
        difficulty,
        position: index + 1,
      })
      .returning({ id: activities.id });
    if (!activity) throw new Error("Insert into activities returned no row.");
    await tx.insert(activityConcepts).values(
      covered.map((slug) => {
        const conceptId = lookup.conceptIdBySlug.get(slug);
        if (!conceptId) throw new Error(`Unknown concept slug ${slug} while persisting items`);
        return { activityId: activity.id, conceptId };
      }),
    );
  }
  return items.length;
}

/** Replaces the module's initial practice quiz and marks it ready. */
export async function persistQuiz(
  db: Db,
  moduleId: string,
  quiz: Quiz,
  catalog: ChunkCatalog,
  lookup: ConceptLookup,
): Promise<{ itemCount: number }> {
  return db.transaction(async (tx) => {
    if ((await countModuleAttempts(tx, moduleId)) > 0) {
      throw new ServiceError(
        "This module already has answers, so its quiz cannot be replaced.",
        "conflict",
      );
    }
    // Only the initial quiz: practice sets and assessments live in the same table.
    await tx
      .delete(activities)
      .where(and(eq(activities.moduleId, moduleId), initialPracticeActivities()));
    const itemCount = await insertQuizItems(tx, { moduleId }, quiz.items, catalog, lookup);
    await tx
      .update(pathModules)
      .set({ quizStatus: "ready", quizError: null })
      .where(eq(pathModules.id, moduleId));
    return { itemCount };
  });
}

/**
 * Stores a practice set's items and marks the set ready. Safe to rerun after a crash; refuses
 * unless the set is still generating.
 */
export async function persistPracticeSet(
  db: Db,
  practiceSetId: string,
  moduleId: string,
  quiz: Quiz,
  catalog: ChunkCatalog,
  lookup: ConceptLookup,
): Promise<{ itemCount: number }> {
  return db.transaction(async (tx) => {
    // Only a set still generating may be (re)filled. A late or duplicate job (the startup sweep
    // re-queues stuck rows) must never replace a ready set's items: deleting them would cascade
    // to the learner's attempts.
    const [row] = await tx
      .select({ status: practiceSets.status })
      .from(practiceSets)
      .where(eq(practiceSets.id, practiceSetId))
      .for("update");
    if (!row) throw new ServiceError("That practice set does not exist.", "not_found");
    if (row.status !== "generating") {
      throw new ServiceError(
        `This practice set is ${row.status}, so its questions cannot be replaced.`,
        "conflict",
      );
    }
    // Items left by an earlier run of this job were never served (the set was not ready).
    await tx.delete(activities).where(practiceSetActivities(practiceSetId));
    const itemCount = await insertQuizItems(
      tx,
      { moduleId, practiceSetId },
      quiz.items,
      catalog,
      lookup,
    );
    await tx
      .update(practiceSets)
      .set({ status: "ready", error: null })
      .where(eq(practiceSets.id, practiceSetId));
    return { itemCount };
  });
}

/**
 * Stores an assessment's items and moves it to in_progress. Refuses unless the assessment is
 * still generating, so a late job can never replace questions the learner has started on.
 */
export async function persistAssessment(
  db: Db,
  assessmentId: string,
  moduleId: string,
  quiz: Quiz,
  catalog: ChunkCatalog,
  lookup: ConceptLookup,
  now: Date,
): Promise<{ itemCount: number }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ status: assessments.status })
      .from(assessments)
      .where(eq(assessments.id, assessmentId))
      .for("update");
    if (!row) throw new ServiceError("That assessment does not exist.", "not_found");
    if (row.status !== "generating") {
      throw new ServiceError(
        `This assessment is ${row.status.replace("_", " ")}, so its questions cannot be replaced.`,
        "conflict",
      );
    }
    await tx.delete(activities).where(assessmentActivities(assessmentId));
    const itemCount = await insertQuizItems(
      tx,
      { moduleId, assessmentId },
      quiz.items,
      catalog,
      lookup,
    );
    await tx
      .update(assessments)
      .set({
        status: "in_progress",
        error: null,
        startedAt: sql`coalesce(${assessments.startedAt}, ${now.toISOString()}::timestamptz)`,
      })
      .where(eq(assessments.id, assessmentId));
    return { itemCount };
  });
}

/** A study guide as stored in `study_guides.guide`: anchors point at chunk uuids. */
export type StoredStudyGuide = StudyGuide;

export function toStoredStudyGuide(guide: StudyGuide, catalog: ChunkCatalog): StoredStudyGuide {
  const translate = (a: Anchor): Anchor => ({
    chunk_id: chunkUuid(catalog, a.chunk_id),
    label: a.label,
  });
  return {
    ...guide,
    key_terms: guide.key_terms.map((t) => ({ ...t, anchors: t.anchors.map(translate) })),
    read: guide.read.map((r) => ({ ...r, anchor: translate(r.anchor) })),
  };
}

export async function persistStudyGuide(
  db: Db,
  moduleId: string,
  guide: StudyGuide,
  catalog: ChunkCatalog,
  promptVersion: string,
): Promise<void> {
  const values = {
    status: "ready" as const,
    error: null,
    guide: toStoredStudyGuide(guide, catalog) as unknown as Record<string, unknown>,
    promptVersion,
  };
  await db
    .insert(studyGuides)
    .values({ moduleId, ...values })
    .onConflictDoUpdate({ target: studyGuides.moduleId, set: values });
}

/** One validated lesson as stored in `lessons.payload`: anchors become chunk uuids. */
export function toLessonPayload(
  lesson: Lessons["lessons"][number],
  catalog: ChunkCatalog,
): LessonPayload {
  return {
    concept_slugs: [...lesson.concept_slugs],
    objectives: [...lesson.objectives],
    estimated_minutes: lesson.estimated_minutes,
    sections: lesson.sections.map((s) => ({
      heading: s.heading,
      body_markdown: s.body_markdown,
      anchors: s.anchors.map((shortId) => chunkUuid(catalog, shortId)),
      beyond_source: s.beyond_source,
    })),
    clear_on: [...lesson.clear_on],
  };
}

/**
 * Replaces the module's lessons and marks `module_lessons` ready, in one transaction. Only a row
 * still generating (or missing) is written: a late duplicate job never replaces lessons that are
 * ready, and so never wipes the learner's read marks. Returns false when it skipped.
 */
export async function persistLessons(
  db: Db,
  moduleId: string,
  data: Lessons,
  catalog: ChunkCatalog,
  promptVersion: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: moduleLessons.status })
      .from(moduleLessons)
      .where(eq(moduleLessons.moduleId, moduleId))
      .for("update");
    if (current && current.status !== "generating") return false;

    await tx.delete(lessonRows).where(eq(lessonRows.moduleId, moduleId));
    await tx.insert(lessonRows).values(
      data.lessons.map((lesson, i) => ({
        moduleId,
        position: i + 1,
        title: lesson.title.trim(),
        payload: toLessonPayload(lesson, catalog) as unknown as Record<string, unknown>,
      })),
    );
    const values = { status: "ready" as const, error: null, promptVersion };
    await tx
      .insert(moduleLessons)
      .values({ moduleId, ...values })
      .onConflictDoUpdate({ target: moduleLessons.moduleId, set: values });
    return true;
  });
}

/** Concepts of one module with ids, slugs and difficulty. */
export async function loadModuleConcepts(db: Db, moduleId: string) {
  return db
    .select({
      id: concepts.id,
      slug: concepts.slug,
      name: concepts.name,
      summary: concepts.summary,
      difficulty: concepts.difficulty,
    })
    .from(moduleConcepts)
    .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
    .where(eq(moduleConcepts.moduleId, moduleId));
}

/** Chunk uuids cited by each concept. */
export async function loadConceptCitations(db: Db, conceptIds: string[]) {
  if (conceptIds.length === 0) return [];
  return db
    .select({ conceptId: conceptSources.conceptId, chunkId: conceptSources.chunkId })
    .from(conceptSources)
    .where(inArray(conceptSources.conceptId, conceptIds));
}

export async function loadMisconceptions(db: Db, conceptIds: string[]) {
  if (conceptIds.length === 0) return [];
  return db
    .select({
      conceptId: misconceptions.conceptId,
      statement: misconceptions.statement,
      correction: misconceptions.correction,
      chunkId: misconceptions.chunkId,
    })
    .from(misconceptions)
    .where(inArray(misconceptions.conceptId, conceptIds));
}

export async function loadPrerequisiteEdges(db: Db, conceptIds: string[]) {
  if (conceptIds.length === 0) return [];
  return db
    .select({ from: conceptEdges.fromConceptId, to: conceptEdges.toConceptId })
    .from(conceptEdges)
    .where(
      and(eq(conceptEdges.kind, "prerequisite"), inArray(conceptEdges.fromConceptId, conceptIds)),
    );
}
