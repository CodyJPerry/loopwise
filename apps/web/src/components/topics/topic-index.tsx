import Link from "next/link";
import { DEPTH_COPY } from "@/lib/depths";
import { formatDate, marginNumber, plural } from "@/lib/format";
import { describeTopicProgress, type TopicProgress } from "@/lib/next-step";
import { cn } from "@/lib/utils";
import type { TopicListItem, TopicProgressRow } from "@/server/services/topics";

const TONE: Record<TopicProgress["tone"], string> = {
  busy: "text-status-busy border-status-busy/35",
  action: "text-status-action border-status-action/40",
  ready: "text-status-ready border-status-ready/40",
  idle: "text-muted-foreground border-border",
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

/** The table of contents: every topic as a numbered entry with dotted leaders. */
export function TopicIndex({
  topics,
  progress,
  now,
}: {
  topics: TopicListItem[];
  progress: Map<string, TopicProgressRow>;
  now: Date;
}) {
  if (topics.length === 0) {
    return (
      <p className="reveal max-w-prose text-lg text-muted-foreground italic">
        Nothing here yet. Start with something you want to understand, not just finish.
      </p>
    );
  }

  return (
    <ol className="space-y-1">
      {topics.map((topic, index) => {
        const row = progress.get(topic.id);
        const p = progressFor(topic, row, now);
        return (
          <li
            key={topic.id}
            className="reveal relative"
            style={{ "--i": index } as React.CSSProperties}
          >
            <span className="marginalia top-3.5" aria-hidden>
              {marginNumber(index)}
            </span>
            <Link
              href={`/topics/${topic.id}`}
              className="group -mx-3 block rounded-md px-3 py-2.5 transition-colors hover:bg-card/80 focus-visible:bg-card/80"
            >
              <span className="flex items-baseline gap-3">
                <span className="font-display text-[1.4rem] leading-tight tracking-[-0.01em] decoration-margin/70 decoration-1 underline-offset-4 group-hover:underline">
                  {topic.title}
                </span>
                <span
                  aria-hidden
                  className="mb-1.5 min-w-6 flex-1 self-end border-b border-dotted border-foreground/25"
                />
                <span className="shrink-0 font-mono text-xs tracking-wide text-muted-foreground uppercase">
                  {DEPTH_COPY[topic.depth].label}
                </span>
              </span>
              {topic.goal ? (
                <span className="mt-0.5 block max-w-prose text-muted-foreground italic">
                  {topic.goal}
                </span>
              ) : null}
              <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span
                  className={cn(
                    "rounded-full border px-2 py-px font-mono text-[0.68rem] tracking-wide",
                    TONE[p.tone],
                  )}
                >
                  {p.status}
                </span>
                {p.progress ? (
                  <span className="font-mono text-xs text-foreground/80">{p.progress}</span>
                ) : null}
                {row?.current && p.tone !== "ready" ? (
                  <span className="min-w-0 truncate text-sm text-muted-foreground italic">
                    {row.current.title}
                  </span>
                ) : null}
              </span>
              <span className="mt-1 block font-mono text-[0.7rem] tracking-wide text-muted-foreground/70">
                {plural(topic.sourceCount, "source")} · updated {formatDate(topic.updatedAt)}
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
