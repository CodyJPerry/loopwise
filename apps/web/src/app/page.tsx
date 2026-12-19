import { NewTopic } from "@/components/topics/new-topic";
import { TopicIndex } from "@/components/topics/topic-index";
import { listTopicProgress, listTopics } from "@/server/services/topics";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [topics, progress] = await Promise.all([listTopics(), listTopicProgress()]);

  return (
    <div className="space-y-16">
      <section aria-labelledby="topics-heading" className="relative">
        <h1
          id="topics-heading"
          className="reveal mb-6 font-display text-5xl tracking-[-0.03em] sm:text-6xl"
        >
          Topics
        </h1>
        <TopicIndex topics={topics} progress={progress} now={new Date()} />
      </section>

      <div className="border-t border-border pt-10">
        <NewTopic autoFocus={topics.length === 0} />
      </div>
    </div>
  );
}
