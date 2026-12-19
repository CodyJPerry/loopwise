// Service layer: topics.
// All business logic for topics lives here. Server actions, route handlers and the
// worker are thin wrappers that call these functions.
import { count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import { learningTopics, sources } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { codeLanguageChoiceSchema, setTopicCodeLanguage } from "./code-language";

export const DEPTHS = ["skim", "learn", "master"] as const;
export type Depth = (typeof DEPTHS)[number];

export const TITLE_MAX = 200;
export const GOAL_MAX = 1000;

export const topicInputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give the topic a title.")
    .max(TITLE_MAX, `Keep the title under ${TITLE_MAX} characters.`),
  depth: z.enum(DEPTHS, { error: "Pick a depth: skim, learn or master." }),
  goal: z
    .string()
    .trim()
    .max(GOAL_MAX, `Keep the goal under ${GOAL_MAX} characters.`)
    .nullish()
    .transform((goal) => (goal ? goal : null)),
  /** Edit topic only: "auto", "none" or a language. Omitted leaves the setting alone. */
  codeLanguage: codeLanguageChoiceSchema.optional(),
});

export type TopicInput = z.input<typeof topicInputSchema>;
export type Topic = typeof learningTopics.$inferSelect;
export type TopicListItem = Topic & { sourceCount: number };

const topicIdSchema = z.uuid();

function isTopicId(id: string): boolean {
  return topicIdSchema.safeParse(id).success;
}

function requireTopicId(id: string): string {
  if (!isTopicId(id)) throw new ServiceError("That topic does not exist.", "not_found");
  return id;
}

export async function listTopics(): Promise<TopicListItem[]> {
  const sourceCounts = db
    .select({ topicId: sources.topicId, sourceCount: count().as("source_count") })
    .from(sources)
    .groupBy(sources.topicId)
    .as("source_counts");

  const rows = await db
    .select({ topic: learningTopics, sourceCount: sourceCounts.sourceCount })
    .from(learningTopics)
    .leftJoin(sourceCounts, eq(sourceCounts.topicId, learningTopics.id))
    .orderBy(desc(learningTopics.updatedAt));

  return rows.map(({ topic, sourceCount }) => ({ ...topic, sourceCount: sourceCount ?? 0 }));
}

export type TopicProgressRow = {
  moduleCount: number;
  masteredCount: number;
  /** The first module not yet mastered on the latest path. */
  current: { id: string; position: number; title: string } | null;
  /** That module's latest assessment attempt, if any. */
  assessment: { status: string; retakeAvailableAt: Date | null } | null;
};

/**
 * Progress for every topic in one read-only query (the home page lists them all), keyed by
 * topic id. Topics without a learning path are absent.
 */
export async function listTopicProgress(): Promise<Map<string, TopicProgressRow>> {
  const result = await db.execute(sql`
    with latest_path as (
      select distinct on (topic_id) id, topic_id
      from learning_paths order by topic_id, version desc
    ), mods as (
      select lp.topic_id, m.id, m.position, m.title, m.mastered_at
      from path_modules m join latest_path lp on lp.id = m.path_id
    ), agg as (
      select topic_id, count(*)::int as module_count, count(mastered_at)::int as mastered_count
      from mods group by topic_id
    ), cur as (
      select distinct on (topic_id) topic_id, id, position, title
      from mods where mastered_at is null order by topic_id, position
    ), last_assessment as (
      select distinct on (a.module_id) a.module_id, a.status, a.retake_available_at
      from assessments a join cur on cur.id = a.module_id
      order by a.module_id, a.attempt_number desc
    )
    select agg.topic_id, agg.module_count, agg.mastered_count,
      cur.id as current_id, cur.position as current_position, cur.title as current_title,
      la.status as assessment_status, la.retake_available_at
    from agg
    left join cur on cur.topic_id = agg.topic_id
    left join last_assessment la on la.module_id = cur.id
  `);
  type Row = {
    topic_id: string;
    module_count: number;
    mastered_count: number;
    current_id: string | null;
    current_position: number | null;
    current_title: string | null;
    assessment_status: string | null;
    retake_available_at: string | Date | null;
  };
  const rows = (result as unknown as { rows: Row[] }).rows;
  return new Map(
    rows.map((r) => [
      r.topic_id,
      {
        moduleCount: r.module_count,
        masteredCount: r.mastered_count,
        current:
          r.current_id && r.current_position !== null
            ? { id: r.current_id, position: r.current_position, title: r.current_title ?? "" }
            : null,
        assessment: r.assessment_status
          ? {
              status: r.assessment_status,
              retakeAvailableAt: r.retake_available_at ? new Date(r.retake_available_at) : null,
            }
          : null,
      },
    ]),
  );
}

/** Returns null for unknown or malformed ids so pages can render a 404. */
export async function getTopic(id: string): Promise<Topic | null> {
  if (!isTopicId(id)) return null;
  const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, id));
  return topic ?? null;
}

export async function createTopic(input: TopicInput): Promise<Topic> {
  // The code language is an Edit-topic setting; a new topic starts detected-from-sources.
  const { codeLanguage: _ignored, ...values } = topicInputSchema.parse(input);
  const [topic] = await db.insert(learningTopics).values(values).returning();
  if (!topic) throw new Error("Insert into learning_topics returned no row.");
  return topic;
}

export async function updateTopic(id: string, input: TopicInput): Promise<Topic> {
  const { codeLanguage, ...values } = topicInputSchema.parse(input);
  const [topic] = await db
    .update(learningTopics)
    .set(values)
    .where(eq(learningTopics.id, requireTopicId(id)))
    .returning();
  if (!topic) throw new ServiceError("That topic no longer exists.", "not_found");
  if (codeLanguage === undefined) return topic;
  await setTopicCodeLanguage(topic.id, codeLanguage);
  return (await getTopic(topic.id)) ?? topic;
}

/** Deletes the topic and, by cascade, its sources, chunks, concepts, paths and attempts. */
export async function deleteTopic(id: string): Promise<void> {
  const deleted = await db
    .delete(learningTopics)
    .where(eq(learningTopics.id, requireTopicId(id)))
    .returning({ id: learningTopics.id });
  if (deleted.length === 0) throw new ServiceError("That topic no longer exists.", "not_found");
}
