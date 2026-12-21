import { ThemeWord } from "@/components/theme-word";
import Link from "next/link";
import { WeekChart } from "@/components/coach/week-chart";
import { MasteryHeatmap } from "@/components/mastery/heatmap";
import { Placeholder, SectionError } from "@/components/page-section";
import { getConfig } from "@/config";
import { settled } from "@/lib/settled";
import { getWeeklyStudy } from "@/server/services/study";
import { getTopicHeatmap } from "@/server/services/review";
import { listTopics } from "@/server/services/topics";

export const dynamic = "force-dynamic";

export default async function ProgressPage() {
  const now = new Date();
  const clock = () => now;
  const timeZone = getConfig().timezone;
  const [study, topics] = await Promise.all([
    settled(getWeeklyStudy({ clock }), "weekly study"),
    settled(listTopics(), "topics"),
  ]);
  const heatmaps = await Promise.all(
    (topics ?? []).map((t) => settled(getTopicHeatmap(t.id, clock), `heatmap for ${t.id}`)),
  );

  return (
    <div className="space-y-12">
      <header className="reveal space-y-2">
        <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] sm:text-[3.25rem]">
          Progress
        </h1>
        <p className="max-w-[40rem] text-[1.0625rem] text-muted-foreground">
          Time spent this week, and how well each concept is holding up.{" "}
          <ThemeWord light="Darker" dark="Brighter" /> tiles are stronger.
        </p>
      </header>

      {study ? (
        <WeekChart study={study} tone="card" headingId="week-heading" />
      ) : (
        <SectionError what="weekly study time" />
      )}

      <section aria-labelledby="mastery-heading" className="space-y-5">
        <h2 id="mastery-heading" className="text-2xl font-extrabold tracking-[-0.02em]">
          Mastery by topic
        </h2>
        {topics === null ? (
          <SectionError what="topic list" />
        ) : topics.length === 0 ? (
          <Placeholder>
            No topics yet.{" "}
            <Link
              href="/topics"
              className="font-semibold text-primary underline-offset-4 hover:underline"
            >
              Add one
            </Link>{" "}
            and its concepts show up here once the map is built.
          </Placeholder>
        ) : (
          topics.map((topic, i) => {
            const modules = heatmaps[i];
            const hasConcepts = modules?.some((m) => m.concepts.length > 0) ?? false;
            return (
              <section
                key={topic.id}
                aria-labelledby={`progress-${topic.id}`}
                className="rounded-xl border border-border bg-card p-5 sm:p-6"
              >
                <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h3
                    id={`progress-${topic.id}`}
                    className="text-[1.1875rem] font-bold tracking-[-0.01em]"
                  >
                    {topic.title}
                  </h3>
                  <Link
                    href={`/topics/${topic.id}`}
                    className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    Open topic
                  </Link>
                </div>
                {modules === null ? (
                  <SectionError what={`mastery heatmap for ${topic.title}`} />
                ) : hasConcepts ? (
                  <MasteryHeatmap
                    modules={modules!}
                    now={now}
                    timeZone={timeZone}
                    conceptHref={(c) => `/topics/${topic.id}#concept-${c.slug}`}
                  />
                ) : (
                  <Placeholder>
                    No concepts yet. They appear once the topic&apos;s learning path is built.
                  </Placeholder>
                )}
              </section>
            );
          })
        )}
      </section>
    </div>
  );
}
