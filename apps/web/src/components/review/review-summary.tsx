import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { StarvedOffer } from "@/components/review/starved-offer";
import { intervalLabel, refresherHref } from "@/lib/review";
import { plural } from "@/lib/format";
import type { ReviewSummary } from "@/server/services/review";

export type SummaryContext = {
  /** Due concepts with no fresh question left, for the "write new questions" offer. */
  starved: { conceptId: string; name: string; moduleId: string }[];
  reuseDays: number;
  exit: { href: string; label: string };
  timeZone: string;
};

type SummaryItem = {
  concept: { id: string };
  module: { position: number; title: string };
  topic: { title: string };
};

/** The end of a session: when each concept comes back, and what slipped. */
export function ReviewSummaryView({
  summary,
  items,
  context,
}: {
  summary: ReviewSummary;
  items: SummaryItem[];
  context: SummaryContext;
}) {
  const where = new Map(items.map((i) => [i.concept.id, i]));
  const dateFormat = new Intl.DateTimeFormat("en", {
    timeZone: context.timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const concepts = summary.concepts.toSorted(
    (a, b) => a.intervalDays - b.intervalDays || a.name.localeCompare(b.name),
  );

  return (
    <div className="reveal space-y-10">
      <header className="space-y-2">
        <p className="font-display text-5xl tracking-[-0.03em] italic">Done for today.</p>
        <p className="text-lg text-muted-foreground">
          {plural(summary.answered, "question")} on {plural(summary.concepts.length, "concept")}.
          Each one is scheduled again, further out the better you recalled it.
        </p>
      </header>

      {summary.newlyNeedsWork.length > 0 ? (
        <div className="space-y-3 rounded-md border border-margin/40 bg-margin/5 px-4 py-4 sm:px-5">
          <p className="flex items-baseline gap-2 font-display text-lg">
            <RotateCcw aria-hidden className="size-4 shrink-0 translate-y-0.5 text-margin" />
            Needs work: {summary.newlyNeedsWork.map((c) => c.name).join(", ")}
          </p>
          <p className="max-w-prose text-muted-foreground">
            Two reviews in a row were Not Yet. The module stays mastered and nothing locks; its
            refresher points you back to the passages and offers a short practice set.
          </p>
          <ul className="space-y-1">
            {summary.newlyNeedsWork.map((c) => (
              <li key={c.conceptId}>
                <Link
                  href={refresherHref(c.topicId, c.moduleId)}
                  className="underline decoration-margin underline-offset-4 hover:decoration-2"
                >
                  Open the refresher for {c.name} →
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <section aria-labelledby="next-reviews-heading" className="space-y-3">
        <h3
          id="next-reviews-heading"
          className="font-mono text-xs tracking-wide text-muted-foreground uppercase"
        >
          Next reviews
        </h3>
        <ol className="divide-y divide-border border-y border-border">
          {concepts.map((c) => {
            const context = where.get(c.conceptId);
            return (
              <li
                key={c.conceptId}
                className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:gap-4"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-display text-lg leading-snug">
                    {c.name}
                    {c.needsWork ? (
                      <span className="ml-2 inline-flex items-baseline gap-1 font-mono text-[0.65rem] tracking-wide text-margin uppercase">
                        <RotateCcw aria-hidden className="size-3 translate-y-px" />
                        Needs work
                      </span>
                    ) : null}
                  </p>
                  {context ? (
                    <p className="text-sm text-muted-foreground">
                      Module {context.module.position}, {context.module.title} ·{" "}
                      {context.topic.title}
                    </p>
                  ) : null}
                </div>
                <p className="shrink-0 font-mono text-[0.78rem] tracking-wide">
                  {intervalLabel(c.intervalDays)}
                  <span className="text-muted-foreground"> · {dateFormat.format(c.nextDueAt)}</span>
                </p>
              </li>
            );
          })}
        </ol>
      </section>

      <StarvedOffer concepts={context.starved} reuseDays={context.reuseDays} />

      <Link
        href={context.exit.href}
        className="inline-block underline decoration-margin underline-offset-4 hover:decoration-2"
      >
        {context.exit.label}
      </Link>
    </div>
  );
}
