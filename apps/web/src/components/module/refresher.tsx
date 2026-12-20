import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { RefresherRequest } from "@/components/module/refresher-request";
import { formatDate, plural } from "@/lib/format";
import { percent } from "@/lib/quiz";
import type { ModuleRefresher } from "@/server/services/review";

/**
 * The module page's answer to a concept slipping in review: what needs work, the passage to
 * re-read for each, and a refresher set on request. The module stays mastered; nothing relocks.
 */
export function RefresherBlock({
  refresher,
  topicId,
  clearAt,
}: {
  refresher: ModuleRefresher;
  topicId: string;
  /** MASTERY_SCORE_THRESHOLD: an answer at or above it clears the flag. */
  clearAt: number;
}) {
  if (refresher.concepts.length === 0) return null;
  const busy = refresher.sets.some((s) => s.status === "generating");
  const ready = refresher.sets.find((s) => s.status === "ready");
  const failed = refresher.sets[0]?.status === "failed";

  return (
    <section
      id="refresher"
      aria-labelledby="refresher-heading"
      className="reveal relative scroll-mt-24 rounded-md border border-margin/35 bg-card/80 px-5 pt-5 pb-6 sm:px-7"
    >
      {/* A folded corner: this page has something to come back to. */}
      <span
        aria-hidden
        className="absolute top-0 right-0 size-0 border-t-[22px] border-l-[22px] border-t-margin/80 border-l-transparent"
      />
      <p className="flex items-center gap-2 font-mono text-[0.7rem] tracking-[0.14em] text-margin uppercase">
        <RotateCcw aria-hidden className="size-3.5" />
        Needs work
      </p>
      <h2
        id="refresher-heading"
        className="mt-2 font-display text-3xl leading-tight tracking-[-0.02em] text-balance"
      >
        {refresher.concepts.length === 1
          ? `${refresher.concepts[0]!.name} has slipped`
          : `${plural(refresher.concepts.length, "concept")} have slipped`}
      </h2>
      <p className="mt-2 max-w-prose text-muted-foreground">
        Two reviews in a row were Not Yet. The module stays mastered and the next one stays open;
        re-read the passage, then a short refresher brings it back. One answer at {percent(clearAt)}
        % or more clears the flag.
      </p>

      <ul className="mt-5 divide-y divide-border border-y border-border">
        {refresher.concepts.map((c) => (
          <li
            key={c.conceptId}
            className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:gap-4"
          >
            <div className="min-w-0 flex-1">
              <p className="font-display text-lg leading-snug">{c.name}</p>
              <p className="font-mono text-[0.68rem] tracking-wide text-muted-foreground">
                Needs work since {formatDate(c.needsWorkSince)}
              </p>
            </div>
            {c.reread ? (
              <Link
                href={`/sources/${c.reread.sourceId}#chunk-${c.reread.position}`}
                className="shrink-0 text-sm underline decoration-margin underline-offset-4 hover:decoration-2"
              >
                <span className="italic">Re-read: </span>
                <span className="font-mono">{c.reread.label}</span>
              </Link>
            ) : (
              <a
                href={`/topics/${topicId}#concept-${c.slug}`}
                className="shrink-0 text-sm underline decoration-margin underline-offset-4 hover:decoration-2"
              >
                See it on the concept map
              </a>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-5 space-y-3">
        {ready ? (
          <p>
            <Link
              href={`/topics/${topicId}/modules/${refresher.moduleId}/practice/${ready.id}`}
              className="font-display text-lg underline decoration-margin underline-offset-4 hover:decoration-2"
            >
              Open the refresher practice →
            </Link>
          </p>
        ) : null}
        {failed ? (
          <p className="text-sm text-destructive italic">
            The last refresher set could not be written. Try again.
          </p>
        ) : null}
        <RefresherRequest moduleId={refresher.moduleId} busy={busy} again={ready !== undefined} />
      </div>
    </section>
  );
}
