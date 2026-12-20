import Link from "next/link";
import { CircleDot, Hourglass, Check, Sprout, TriangleAlert, type LucideIcon } from "lucide-react";
import { ModuleBar } from "@/components/coach/module-bar";
import { DEPTH_COPY } from "@/lib/depths";
import { formatDate, plural } from "@/lib/format";
import { describeTopicProgress, type TopicProgress } from "@/lib/next-step";
import { cn } from "@/lib/utils";
import type { TopicListItem, TopicProgressRow } from "@/server/services/topics";

// The status always carries a word and an icon, so the tone colour is never the only signal.
const TONE: Record<TopicProgress["tone"], { className: string; icon: LucideIcon }> = {
  busy: { className: "bg-status-busy/10 text-status-busy", icon: Hourglass },
  action: { className: "bg-status-action/10 text-status-action", icon: TriangleAlert },
  ready: { className: "bg-primary text-primary-foreground", icon: Check },
  idle: { className: "bg-teal-soft text-teal-ink", icon: CircleDot },
};

function progressFor(topic: TopicListItem, row: TopicProgressRow | undefined, now: Date) {
  return describeTopicProgress(
    {
      generationStatus: topic.generationStatus,
      sourceCount: topic.sourceCount,
      moduleCount: row?.moduleCount ?? 0,
      masteredCount: row?.masteredCount ?? 0,
      currentPosition: row?.current?.position ?? null,
      assessment: row?.assessment ?? null,
    },
    now,
  );
}

function TopicStatus({ progress }: { progress: TopicProgress }) {
  const notYet = progress.status.startsWith("Not Yet");
  const { className, icon: Icon } = notYet
    ? { className: "bg-status-busy/10 text-status-busy", icon: Sprout }
    : TONE[progress.tone];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {progress.status}
    </span>
  );
}

/** "Module 2 of 7" for a path in progress, "7 of 7 mastered" once done, null without a path. */
function moduleLine(row: TopicProgressRow | undefined): string | null {
  if (!row || row.moduleCount === 0) return null;
  if (!row.current) return `${row.moduleCount} of ${row.moduleCount} modules mastered`;
  return `Module ${row.current.position} of ${row.moduleCount}`;
}

/** Where a course topic sits in its program, keyed by topic id. */
export type TopicProgramMap = Map<string, { title: string; position: number; count: number }>;

type TopicListProps = {
  topics: TopicListItem[];
  progress: Map<string, TopicProgressRow>;
  now: Date;
  /** Course topics get a "Part of {program}" chip. */
  programs?: TopicProgramMap;
};

/** The Topics page: every topic as a card with its path progress, status and last change. */
export function TopicIndex({ topics, progress, now, programs }: TopicListProps) {
  if (topics.length === 0) {
    return (
      <p className="rounded-xl border-[1.5px] border-dashed border-locked px-5 py-6 text-muted-foreground">
        No topics yet. Add something you want to understand, and Loopwise builds a concept map and a
        learning path from it.
      </p>
    );
  }

  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {topics.map((topic, index) => {
        const row = progress.get(topic.id);
        const p = progressFor(topic, row, now);
        const modules = moduleLine(row);
        const program = programs?.get(topic.id);
        return (
          <li key={topic.id} className="reveal" style={{ "--i": index } as React.CSSProperties}>
            <Link
              href={`/topics/${topic.id}`}
              className="group flex h-full flex-col gap-3 rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgb(23_32_30/0.04)] transition-[border-color,box-shadow] hover:border-primary/40 hover:shadow-[0_4px_14px_rgb(23_32_30/0.07)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:p-6"
            >
              <span className="flex items-start justify-between gap-3">
                <span className="text-[1.3125rem] leading-tight font-bold tracking-[-0.015em] text-balance group-hover:text-primary-hover">
                  {topic.title}
                </span>
                <TopicStatus progress={p} />
              </span>
              {program ? (
                <span className="-mt-1 inline-flex max-w-full self-start rounded-full bg-teal-soft px-2.5 py-1 text-xs font-semibold text-teal-ink">
                  <span className="truncate">
                    Part of {program.title}
                    <span className="font-normal">
                      , course {program.position} of {program.count}
                    </span>
                  </span>
                </span>
              ) : null}
              {topic.goal ? (
                <span className="line-clamp-2 text-[0.9375rem] text-muted-foreground">
                  {topic.goal}
                </span>
              ) : null}
              {modules ? (
                <span className="mt-auto space-y-2 pt-1">
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-semibold">{modules}</span>
                    <span className="text-muted-foreground">
                      {plural(row?.masteredCount ?? 0, "module")} mastered
                    </span>
                  </span>
                  <ModuleBar
                    moduleCount={row!.moduleCount}
                    masteredCount={row!.masteredCount}
                    currentPosition={row!.current?.position ?? null}
                  />
                  {row?.current ? (
                    <span className="block truncate text-sm text-muted-foreground">
                      Now: {row.current.title}
                    </span>
                  ) : null}
                </span>
              ) : null}
              <span
                className={cn(
                  "flex flex-wrap gap-x-2 border-t border-border pt-3 text-xs text-ink-muted",
                  !modules && "mt-auto",
                )}
              >
                <span>{DEPTH_COPY[topic.depth].label}</span>
                <span aria-hidden>·</span>
                <span>{plural(topic.sourceCount, "source")}</span>
                <span aria-hidden>·</span>
                <span>Last activity {formatDate(topic.updatedAt)}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Today's side column: up to `limit` topics, each with "Module 2 of 7" and its segment bar. */
export function TopicGlance({
  topics,
  progress,
  now,
  limit = 3,
}: TopicListProps & { limit?: number }) {
  const shown = topics.slice(0, limit);
  return (
    <section
      aria-labelledby="glance-heading"
      className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-[1.375rem]"
    >
      <h2 id="glance-heading" className="text-[0.8125rem] font-semibold text-muted-foreground">
        Your topics
      </h2>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing yet. Your first topic shows up here.
        </p>
      ) : (
        <ul className="flex flex-col gap-4">
          {shown.map((topic) => {
            const row = progress.get(topic.id);
            const modules = moduleLine(row);
            return (
              <li key={topic.id} className="space-y-2">
                <Link
                  href={`/topics/${topic.id}`}
                  className="flex items-baseline justify-between gap-3 rounded-sm hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span className="min-w-0 truncate text-[0.9375rem] font-semibold">
                    {topic.title}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {modules ?? progressFor(topic, row, now).status}
                  </span>
                </Link>
                {row && row.moduleCount > 0 ? (
                  <ModuleBar
                    moduleCount={row.moduleCount}
                    masteredCount={row.masteredCount}
                    currentPosition={row.current?.position ?? null}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Link
        href="/topics"
        className="self-start rounded-sm text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {topics.length > shown.length ? `All ${plural(topics.length, "topic")}` : "All topics"}
      </Link>
    </section>
  );
}
