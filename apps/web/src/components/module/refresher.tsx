import Link from "next/link";
import { displayAnchor } from "@/lib/anchor-label";
import { StatusPill } from "@/components/coach/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { RefresherRequest } from "@/components/module/refresher-request";
import { formatDate, plural } from "@/lib/format";
import { percent } from "@/lib/quiz";
import type { ModuleRefresher } from "@/server/services/review";

const link = "shrink-0 text-sm font-semibold text-primary hover:text-primary-hover hover:underline";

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
      className="reveal scroll-mt-24 rounded-xl border border-border bg-card p-5 sm:p-[1.375rem]"
    >
      <StatusPill status="needs-work" />
      <h2
        id="refresher-heading"
        className="mt-3 text-[1.3125rem] leading-snug font-bold tracking-[-0.015em] text-balance"
      >
        {refresher.concepts.length === 1
          ? `${refresher.concepts[0]!.name} has slipped`
          : `${plural(refresher.concepts.length, "concept")} have slipped`}
      </h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        Two reviews in a row were Not Yet. The module stays mastered and the next one stays open.
        Re-read the passage, then a short refresher brings it back. One answer at {percent(clearAt)}
        % or more clears the flag.
      </p>

      <ul className="mt-4 divide-y divide-border border-y border-border">
        {refresher.concepts.map((c) => (
          <li
            key={c.conceptId}
            className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4"
          >
            <div className="min-w-0 flex-1">
              <p className="text-[0.9375rem] font-semibold">{c.name}</p>
              <p className="text-[0.8125rem] text-muted-foreground">
                Needs work since {formatDate(c.needsWorkSince)}
              </p>
            </div>
            {c.reread ? (
              <Link
                href={`/sources/${c.reread.sourceId}#chunk-${c.reread.position}`}
                className={link}
              >
                Re-read {displayAnchor(c.reread.label)}
              </Link>
            ) : (
              <a href={`/topics/${topicId}#concept-${c.slug}`} className={link}>
                See it on the concept map
              </a>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {ready ? (
          <Link
            href={`/topics/${topicId}/modules/${refresher.moduleId}/practice/${ready.id}`}
            className={buttonVariants({ size: "lg" })}
          >
            Open the refresher practice
          </Link>
        ) : null}
        <RefresherRequest moduleId={refresher.moduleId} busy={busy} again={ready !== undefined} />
        {failed ? (
          <p className="w-full text-sm text-destructive">
            The last refresher set could not be written. Try again.
          </p>
        ) : null}
      </div>
    </section>
  );
}
