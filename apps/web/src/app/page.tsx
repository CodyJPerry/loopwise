import { settled } from "@/components/notebook-section";
import { ReviewPanel } from "@/components/review/review-panel";
import { NewTopic } from "@/components/topics/new-topic";
import { TopicIndex } from "@/components/topics/topic-index";
import { getConfig } from "@/config";
import { getReviewQueue } from "@/server/services/review";
import { listTopicProgress, listTopics } from "@/server/services/topics";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const now = new Date();
  const [topics, progress, queue] = await Promise.all([
    listTopics(),
    listTopicProgress(),
    settled(getReviewQueue({ clock: () => now }), "review queue"),
  ]);

  return (
    <div className="space-y-16">
      {queue ? <ReviewPanel queue={queue} now={now} timeZone={getConfig().timezone} /> : null}

      <section aria-labelledby="topics-heading" className="relative">
        <h1
          id="topics-heading"
          className="reveal mb-6 font-display text-5xl tracking-[-0.03em] sm:text-6xl"
        >
          Topics
        </h1>
        <TopicIndex topics={topics} progress={progress} now={now} />
      </section>

      <div className="border-t border-border pt-10">
        <NewTopic autoFocus={topics.length === 0} />
      </div>
    </div>
  );
}
