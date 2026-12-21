// Polling payload for the topic page: source statuses, generation status, module quiz state.
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import { initialPracticeActivities } from "@/server/db/scopes";
import {
  activities,
  assessments,
  learningPaths,
  learningTopics,
  moduleLessons,
  pathModules,
  practiceSets,
  studyGuides,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import type { ModuleState } from "@/server/progress/rules";
import { getPathModuleStates } from "./module-progress";
import { listSources, type SourceSummary } from "./sources";

export type TopicStatus = {
  topicId: string;
  generationStatus: (typeof learningTopics.$inferSelect)["generationStatus"];
  generationError: string | null;
  sources: Pick<SourceSummary, "id" | "title" | "status" | "error" | "chunkCount">[];
  /**
   * Modules of the latest learning path. `quizStatus`: "none" (not generated yet), "generating",
   * "ready" (quiz items exist) or "failed" (`quizError` says why).
   */
  modules: {
    id: string;
    position: number;
    title: string;
    activityCount: number;
    quizStatus: (typeof pathModules.$inferSelect)["quizStatus"];
    quizError: string | null;
    /** Mastery gate. `reasons` explain a locked module in plain language. */
    state: ModuleState;
    reasons: string[];
    /** null until a study guide has been requested for the module. */
    studyGuideStatus: (typeof studyGuides.$inferSelect)["status"] | null;
    /** null until lessons have been requested for the module. */
    lessonsStatus: (typeof moduleLessons.$inferSelect)["status"] | null;
    practiceSets: {
      id: string;
      reason: (typeof practiceSets.$inferSelect)["reason"];
      status: (typeof practiceSets.$inferSelect)["status"];
    }[];
    /** The module's latest assessment attempt, if any. */
    assessment: {
      id: string;
      attemptNumber: number;
      status: (typeof assessments.$inferSelect)["status"];
    } | null;
  }[];
};

export async function getTopicStatus(topicId: string): Promise<TopicStatus> {
  if (!z.uuid().safeParse(topicId).success) {
    throw new ServiceError("That topic does not exist.", "not_found");
  }
  const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
  if (!topic) throw new ServiceError("That topic does not exist.", "not_found");

  const sourceRows = await listSources(topicId);

  const [latestPath] = await db
    .select({ id: learningPaths.id })
    .from(learningPaths)
    .where(eq(learningPaths.topicId, topicId))
    .orderBy(desc(learningPaths.version))
    .limit(1);

  const moduleRows = latestPath
    ? await db
        .select({
          id: pathModules.id,
          position: pathModules.position,
          title: pathModules.title,
          quizStatus: pathModules.quizStatus,
          quizError: pathModules.quizError,
        })
        .from(pathModules)
        .where(eq(pathModules.pathId, latestPath.id))
        .orderBy(asc(pathModules.position))
    : [];

  const counts = moduleRows.length
    ? await db
        .select({ moduleId: activities.moduleId, total: count() })
        .from(activities)
        .where(
          and(
            inArray(
              activities.moduleId,
              moduleRows.map((m) => m.id),
            ),
            // Initial practice quiz only: practice sets and assessments have their own counts.
            initialPracticeActivities(),
          ),
        )
        .groupBy(activities.moduleId)
    : [];
  const countByModule = new Map(counts.map((c) => [c.moduleId, c.total]));

  const moduleIds = moduleRows.map((m) => m.id);
  const [gateStates, guideRows, setRows, assessmentRows, lessonRows] =
    moduleIds.length && latestPath
      ? await Promise.all([
          getPathModuleStates(db, latestPath.id),
          db.select().from(studyGuides).where(inArray(studyGuides.moduleId, moduleIds)),
          db
            .select()
            .from(practiceSets)
            .where(inArray(practiceSets.moduleId, moduleIds))
            .orderBy(asc(practiceSets.createdAt)),
          db
            .select()
            .from(assessments)
            .where(inArray(assessments.moduleId, moduleIds))
            .orderBy(asc(assessments.attemptNumber)),
          db
            .select({ moduleId: moduleLessons.moduleId, status: moduleLessons.status })
            .from(moduleLessons)
            .where(inArray(moduleLessons.moduleId, moduleIds)),
        ])
      : [new Map(), [], [], [], []];

  return {
    topicId,
    generationStatus: topic.generationStatus,
    generationError: topic.generationError,
    sources: sourceRows.map(({ id, title, status, error, chunkCount }) => ({
      id,
      title,
      status,
      error,
      chunkCount,
    })),
    modules: moduleRows.map((m) => {
      const latestAssessment = assessmentRows.filter((a) => a.moduleId === m.id).at(-1);
      return {
        ...m,
        activityCount: countByModule.get(m.id) ?? 0,
        state: gateStates.get(m.id)?.state ?? "locked",
        reasons: gateStates.get(m.id)?.reasons ?? [],
        studyGuideStatus: guideRows.find((g) => g.moduleId === m.id)?.status ?? null,
        lessonsStatus: lessonRows.find((l) => l.moduleId === m.id)?.status ?? null,
        practiceSets: setRows
          .filter((s) => s.moduleId === m.id)
          .map((s) => ({ id: s.id, reason: s.reason, status: s.status })),
        assessment: latestAssessment
          ? {
              id: latestAssessment.id,
              attemptNumber: latestAssessment.attemptNumber,
              status: latestAssessment.status,
            }
          : null,
      };
    }),
  };
}
