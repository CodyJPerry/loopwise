// Gathers what `planToday` needs: the review queue, each topic's current next step and the
// concepts that need work. No new decisions live here; the ordering and copy are in
// lib/today-plan.ts. Reuses the review queue, the topic progress read and the same next-step glue
// as the topic and module pages.
import { and, desc, eq, isNotNull, max } from "drizzle-orm";
import { nextStepFor } from "@/components/topic/next-step-data";
import { getConfig } from "@/config";
import type { PlanCompanion } from "@/lib/companion";
import type {
  PendingStatus,
  PlanNeedsWork,
  PlanPendingTopic,
  PlanTodayInput,
  PlanTopic,
} from "@/lib/today-plan";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  activities,
  attempts,
  conceptMastery,
  concepts,
  learningPaths,
  learningTopics,
  moduleConcepts,
  pathModules,
} from "@/server/db/schema";
import { getModuleProgress } from "@/server/services/assessments";
import { getProgramsForToday } from "@/server/services/programs";
import type { TodayProject } from "@/lib/project-view";
import { getProjectsForToday } from "@/server/services/projects";
import { listOpenDrafts } from "@/server/services/program-drafts";
import { listReadyReplans } from "@/server/services/program-replans";
import { getReviewQueue } from "@/server/services/review";
import { listTopicProgress, listTopics } from "@/server/services/topics";

/** Latest answer per topic. Topics never answered are absent. */
async function lastAnswerByTopic(db: Db): Promise<Map<string, Date>> {
  const rows = await db
    .select({ topicId: learningPaths.topicId, last: max(attempts.createdAt) })
    .from(attempts)
    .innerJoin(activities, eq(activities.id, attempts.activityId))
    .innerJoin(pathModules, eq(pathModules.id, activities.moduleId))
    .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
    .groupBy(learningPaths.topicId);
  return new Map(rows.flatMap((r) => (r.last ? [[r.topicId, r.last] as const] : [])));
}

/** Concepts flagged "needs work", with where to refresh them. One row per concept. */
async function needsWorkConcepts(db: Db): Promise<PlanNeedsWork[]> {
  const rows = await db
    .select({
      conceptId: concepts.id,
      conceptName: concepts.name,
      topicId: learningTopics.id,
      topicTitle: learningTopics.title,
      moduleId: pathModules.id,
      moduleTitle: pathModules.title,
    })
    .from(conceptMastery)
    .innerJoin(concepts, eq(concepts.id, conceptMastery.conceptId))
    .innerJoin(learningTopics, eq(learningTopics.id, concepts.topicId))
    .innerJoin(moduleConcepts, eq(moduleConcepts.conceptId, concepts.id))
    .innerJoin(pathModules, eq(pathModules.id, moduleConcepts.moduleId))
    .where(and(isNotNull(conceptMastery.needsWorkSince), isNotNull(conceptMastery.enrolledAt)))
    .orderBy(desc(conceptMastery.needsWorkSince), concepts.name);
  const unique = new Map<string, PlanNeedsWork>();
  for (const { conceptId, ...row } of rows) if (!unique.has(conceptId)) unique.set(conceptId, row);
  return [...unique.values()];
}

function pendingStatus(topic: { generationStatus: string; sourceCount: number }): PendingStatus {
  if (topic.generationStatus === "mapping" || topic.generationStatus === "pathing") {
    return "generating";
  }
  if (topic.generationStatus === "failed") return "failed";
  return topic.sourceCount === 0 ? "needs-sources" : "needs-map";
}

/** Programs are an extra on Today: if they cannot be read, plan without them. */
async function programsForToday(): Promise<Awaited<ReturnType<typeof getProgramsForToday>>> {
  try {
    return await getProgramsForToday();
  } catch (error) {
    console.error("[today] skipped programs:", error);
    return { startableCourses: [], courseTopics: new Map(), companions: [] };
  }
}

/**
 * `companions` is extra to `PlanTodayInput` until lib/today-plan.ts adds
 * `companions?: PlanCompanion[]` to it; the planner ignores what it does not know.
 */
export type TodayPlanInput = PlanTodayInput & {
  companions: PlanCompanion[];
  drafts: NonNullable<PlanTodayInput["drafts"]>;
  replans: NonNullable<PlanTodayInput["replans"]>;
  /** Courses whose project needs the owner (brief to request, repo to submit, review to read). */
  projects: TodayProject[];
};

export async function getTodayPlanInput(
  options: { clock?: () => Date } = {},
  db: Db = defaultDb,
): Promise<TodayPlanInput> {
  const clock = options.clock ?? (() => new Date());
  const now = clock();

  const [queue, topics, progress, lastAnswers, needsWork, programData] = await Promise.all([
    getReviewQueue({ clock }, db),
    listTopics(),
    listTopicProgress(),
    lastAnswerByTopic(db),
    needsWorkConcepts(db),
    programsForToday(),
  ]);

  const planTopics = await Promise.all(
    topics.map(async (topic): Promise<PlanTopic | null> => {
      const row = progress.get(topic.id);
      if (!row?.current) return null;
      try {
        const moduleProgress = await getModuleProgress(row.current.id, { db, clock });
        const step = await nextStepFor(moduleProgress);
        const program = programData.courseTopics.get(topic.id);
        return {
          topicId: topic.id,
          title: topic.title,
          ...(program ? { program } : {}),
          lastActiveAt: lastAnswers.get(topic.id) ?? topic.updatedAt,
          moduleId: row.current.id,
          modulePosition: row.current.position,
          moduleCount: row.moduleCount,
          moduleTitle: row.current.title,
          step: {
            kind: step.kind,
            status: step.status,
            action: step.action,
            href: step.href,
            ...(step.lesson ? { lesson: step.lesson } : {}),
          },
          // The same view the step was decided from, so the two can never disagree.
          retakeAvailableAt: moduleProgress.retake?.retakeAvailableAt ?? null,
        };
      } catch (error) {
        // One topic that changes under us (deleted or regenerated between the list read and this
        // one) must not take the whole Today page down: plan without it.
        console.error(`[today] skipped topic ${topic.id}:`, error);
        return null;
      }
    }),
  );

  const pending: PlanPendingTopic[] = topics.flatMap((topic) => {
    const row = progress.get(topic.id);
    // A path exists: either it has a current module (above) or every module is mastered.
    if (row && row.moduleCount > 0) return [];
    return [
      {
        topicId: topic.id,
        title: topic.title,
        lastActiveAt: lastAnswers.get(topic.id) ?? topic.updatedAt,
        status: pendingStatus(topic),
      },
    ];
  });

  return {
    now,
    timezone: getConfig().timezone,
    review: {
      dueCount: queue.dueCount,
      estimatedMinutes: queue.estimatedMinutes,
      openSessionId: queue.openSessionId,
      nextDueAt: queue.nextDueAt,
      enrolledCount: queue.enrolledCount,
    },
    needsWork,
    topics: planTopics.filter((t): t is PlanTopic => t !== null),
    pending,
    startableCourses: programData.startableCourses,
    companions: programData.companions,
    drafts: (await listOpenDrafts())
      .filter((d) => d.status === "ready")
      .map((d) => ({ draftId: d.id, subject: d.subject, title: d.title })),
    replans: await listReadyReplans(),
    projects: await getProjectsForToday(),
  };
}
