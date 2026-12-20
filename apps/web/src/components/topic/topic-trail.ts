import { topicCrumbs, type Crumb } from "@/components/breadcrumbs";
import { getCourseContextForTopic } from "@/server/services/programs";

/**
 * The crumb trail for a page under a topic, with the program and course when the topic is a
 * course. A failed course lookup falls back to the plain "Topics / {title}" trail.
 */
export async function topicTrail(topic: { id: string; title: string }): Promise<Crumb[]> {
  const course = await getCourseContextForTopic(topic.id).catch(() => null);
  return topicCrumbs(topic, course);
}
