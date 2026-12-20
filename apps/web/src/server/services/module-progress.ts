// Module gate state (locked / open / mastered) for a learning path, plus the guard other
// services call before they touch a module. Kept free of generation and grading imports so
// attempts, quizzes and generation can all depend on it without import cycles.
import { and, asc, desc, eq, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { getConfig } from "@/config";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  conceptEdges,
  concepts,
  learningPaths,
  moduleConcepts,
  pathModules,
  programCourses,
} from "@/server/db/schema";
import { decideCourseState } from "@/lib/course-state";
import { ServiceError } from "@/server/errors";
import { getConceptEvidence } from "@/server/progress/evidence";
import { decideModuleState, evaluateConcept, type ModuleState } from "@/server/progress/rules";

export type ModuleStateInfo = {
  moduleId: string;
  position: number;
  title: string;
  masteredAt: Date | null;
  state: ModuleState;
  reasons: string[];
};

/**
 * Why the path's topic cannot be studied yet because its course is locked, or null when the topic
 * is not a course or its course is open. One lookup per call. In practice a course only starts
 * once it is unlocked and completion is sticky, so this is a guard against hand-edited data.
 */
async function getCourseLockReason(db: Db, pathId: string): Promise<string | null> {
  const [course] = await db
    .select({
      programId: programCourses.programId,
      position: programCourses.position,
      title: programCourses.title,
      topicId: programCourses.topicId,
      completedAt: programCourses.completedAt,
    })
    .from(learningPaths)
    .innerJoin(programCourses, eq(programCourses.topicId, learningPaths.topicId))
    .where(eq(learningPaths.id, pathId));
  if (!course || course.completedAt !== null) return null;
  const [previous] = await db
    .select({
      position: programCourses.position,
      title: programCourses.title,
      completedAt: programCourses.completedAt,
    })
    .from(programCourses)
    .where(
      and(
        eq(programCourses.programId, course.programId),
        lt(programCourses.position, course.position),
      ),
    )
    .orderBy(desc(programCourses.position))
    .limit(1);
  const { state, reasons } = decideCourseState({
    position: course.position,
    title: course.title,
    completedAt: course.completedAt,
    topicId: course.topicId,
    previous: previous ?? null,
    topicProgress: null,
  });
  return state === "locked" ? (reasons[0] ?? null) : null;
}

/**
 * Gate state of every module in a path.
 *
 * Cross-module prerequisites are only checked against EARLIER modules: the learning-path
 * semantic check already orders prerequisites, and looking forward could deadlock a path.
 * A prerequisite concept is satisfied when its module is mastered or the concept itself meets
 * the mastery rule.
 */
export async function getPathModuleStates(
  db: Db,
  pathId: string,
): Promise<Map<string, ModuleStateInfo>> {
  const modules = await db
    .select({
      id: pathModules.id,
      position: pathModules.position,
      title: pathModules.title,
      masteredAt: pathModules.masteredAt,
    })
    .from(pathModules)
    .where(eq(pathModules.pathId, pathId))
    .orderBy(asc(pathModules.position));
  const moduleIds = modules.map((m) => m.id);
  const result = new Map<string, ModuleStateInfo>();
  if (modules.length === 0) return result;

  const conceptRows = await db
    .select({ moduleId: moduleConcepts.moduleId, conceptId: concepts.id, name: concepts.name })
    .from(moduleConcepts)
    .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
    .where(inArray(moduleConcepts.moduleId, moduleIds));
  const conceptIds = conceptRows.map((c) => c.conceptId);
  const moduleOf = new Map(conceptRows.map((c) => [c.conceptId, c.moduleId]));
  const nameOf = new Map(conceptRows.map((c) => [c.conceptId, c.name]));
  const positionOf = new Map(modules.map((m) => [m.id, m.position]));
  const byId = new Map(modules.map((m) => [m.id, m]));

  const edges = conceptIds.length
    ? await db
        .select({ from: conceptEdges.fromConceptId, to: conceptEdges.toConceptId })
        .from(conceptEdges)
        .where(
          and(
            eq(conceptEdges.kind, "prerequisite"),
            inArray(conceptEdges.toConceptId, conceptIds),
            inArray(conceptEdges.fromConceptId, conceptIds),
          ),
        )
    : [];

  // Prerequisites that sit in an earlier module than the concept that needs them.
  const crossEdges = edges.filter((e) => {
    const fromModule = moduleOf.get(e.from);
    const toModule = moduleOf.get(e.to);
    return (
      fromModule !== undefined &&
      toModule !== undefined &&
      fromModule !== toModule &&
      (positionOf.get(fromModule) ?? 0) < (positionOf.get(toModule) ?? 0)
    );
  });

  const courseLockReason = await getCourseLockReason(db, pathId);
  const config = getConfig();
  const evidence = await getConceptEvidence(
    db,
    crossEdges.map((e) => e.from),
    config.timezone,
  );

  modules.forEach((m, index) => {
    const previous = index > 0 ? modules[index - 1]! : null;
    const neededHere = crossEdges.filter((e) => moduleOf.get(e.to) === m.id);
    // Several concepts can share one prerequisite; list each prerequisite concept once.
    const prereqs = [...new Map(neededHere.map((e) => [e.from, e])).values()].map((e) => {
      const prereqModule = byId.get(moduleOf.get(e.from)!)!;
      const meetsRule = evaluateConcept(evidence.get(e.from)!, config.mastery).mastered;
      return {
        conceptName: nameOf.get(e.from) ?? "a prerequisite",
        satisfied: prereqModule.masteredAt !== null || meetsRule,
      };
    });
    const decision = decideModuleState({
      position: m.position,
      masteredAt: m.masteredAt,
      previousModule: previous ? { title: previous.title, masteredAt: previous.masteredAt } : null,
      crossModulePrereqs: prereqs,
      courseLockReason,
    });
    result.set(m.id, {
      moduleId: m.id,
      position: m.position,
      title: m.title,
      masteredAt: m.masteredAt,
      ...decision,
    });
  });
  return result;
}

/** State and reasons for one module. Throws not_found for an unknown module. */
export async function getModuleStateFor(
  moduleId: string,
  db: Db = defaultDb,
): Promise<{ state: ModuleState; reasons: string[] }> {
  if (!z.uuid().safeParse(moduleId).success) {
    throw new ServiceError("That module does not exist.", "not_found");
  }
  const [mod] = await db
    .select({ pathId: pathModules.pathId })
    .from(pathModules)
    .where(eq(pathModules.id, moduleId));
  if (!mod) throw new ServiceError("That module does not exist.", "not_found");
  const info = (await getPathModuleStates(db, mod.pathId)).get(moduleId);
  if (!info) throw new ServiceError("That module does not exist.", "not_found");
  return { state: info.state, reasons: info.reasons };
}

export function lockedMessage(reasons: string[]): string {
  return `This module is locked. ${reasons.join(". ")}.`;
}

/** Refuses locked modules with the reasons. Used by every practice and assessment entry point. */
export async function requireModuleUnlocked(
  moduleId: string,
  db: Db = defaultDb,
): Promise<{ state: Exclude<ModuleState, "locked"> }> {
  const { state, reasons } = await getModuleStateFor(moduleId, db);
  if (state === "locked") throw new ServiceError(lockedMessage(reasons), "conflict");
  return { state };
}

/** The topic a module belongs to, read server-side so actions never trust a client topic id. */
export async function getTopicIdForModule(moduleId: string, db: Db = defaultDb): Promise<string> {
  if (!z.uuid().safeParse(moduleId).success) {
    throw new ServiceError("That module does not exist.", "not_found");
  }
  const [row] = await db
    .select({ topicId: learningPaths.topicId })
    .from(pathModules)
    .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
    .where(eq(pathModules.id, moduleId));
  if (!row) throw new ServiceError("That module does not exist.", "not_found");
  return row.topicId;
}
