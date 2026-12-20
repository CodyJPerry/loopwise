import { SectionError } from "@/components/page-section";
import { NewTopic } from "@/components/topics/new-topic";
import { TopicIndex } from "@/components/topics/topic-index";
import { plural } from "@/lib/format";
import { settled } from "@/lib/settled";
import { getProgramsForToday } from "@/server/services/programs";
import { listTopicProgress, listTopics } from "@/server/services/topics";

export const dynamic = "force-dynamic";

export default async function TopicsPage() {
  const now = new Date();
  const [topics, progress, programs] = await Promise.all([
    settled(listTopics(), "topics"),
    settled(listTopicProgress(), "topic progress"),
    // Only for the "Part of" chips: if it fails the list still renders, without them.
    settled(getProgramsForToday(), "programs"),
  ]);

  return (
    <div className="space-y-12">
      <header className="reveal space-y-2">
        <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] sm:text-[3.25rem]">
          Topics
        </h1>
        <p className="text-[1.0625rem] text-muted-foreground">
          {topics && topics.length > 0
            ? `${plural(topics.length, "topic")}. Open one to see its path, concepts and sources.`
            : "Everything you are learning, each with its own concept map and path."}
        </p>
      </header>

      <section aria-label="Your topics">
        {topics ? (
          <TopicIndex
            topics={topics}
            progress={progress ?? new Map()}
            now={now}
            programs={programs?.courseTopics}
          />
        ) : (
          <SectionError what="topic list" />
        )}
      </section>

      <NewTopic autoFocus={topics !== null && topics.length === 0} />
    </div>
  );
}
