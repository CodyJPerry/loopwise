import Link from "next/link";
import { StatusPill } from "@/components/coach/status-pill";
import { buttonVariants } from "@/components/ui/button";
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
    <div className="reveal space-y-6">
      <header className="space-y-2 rounded-xl bg-teal-soft p-6 sm:p-7">
        <StatusPill status="mastered" label="Session complete" />
        <p className="text-[2.75rem] leading-none font-extrabold tracking-[-0.04em] text-teal-ink">
          Done for today.
        </p>
        <p className="text-base text-teal-ink/85">
          {plural(summary.answered, "question")} on {plural(summary.concepts.length, "concept")}.
          Each one is scheduled again, further out the better you recalled it.
        </p>
      </header>

      {summary.newlyNeedsWork.length > 0 ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-5 sm:p-6">
          <StatusPill status="needs-work" />
          <p className="text-[1.0625rem] font-bold">
            {summary.newlyNeedsWork.map((c) => c.name).join(", ")}
          </p>
          <p className="max-w-prose text-sm text-muted-foreground">
            Two reviews in a row were Not Yet. The module stays mastered and nothing locks; its
            refresher points you back to the passages and offers a short practice set.
          </p>
          <ul className="space-y-1">
            {summary.newlyNeedsWork.map((c) => (
              <li key={c.conceptId}>
                <Link
                  href={refresherHref(c.topicId, c.moduleId)}
                  className="text-sm font-semibold text-primary hover:underline"
                >
                  Open the refresher for {c.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <section
        aria-labelledby="next-reviews-heading"
        className="space-y-3 rounded-xl border border-border bg-card p-5 sm:p-6"
      >
        <h3 id="next-reviews-heading" className="text-[1.0625rem] font-bold">
          Next reviews
        </h3>
        <ol className="divide-y divide-border">
          {concepts.map((c) => {
            const context = where.get(c.conceptId);
            return (
              <li
                key={c.conceptId}
                className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-4"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-[0.9375rem] font-semibold">
                    {c.name}
                    {c.needsWork ? <StatusPill status="needs-work" /> : null}
                  </p>
                  {context ? (
                    <p className="text-[0.8125rem] text-muted-foreground">
                      Module {context.module.position}, {context.module.title},{" "}
                      {context.topic.title}
                    </p>
                  ) : null}
                </div>
                <p className="shrink-0 text-sm font-semibold">
                  {intervalLabel(c.intervalDays)}
                  <span className="font-normal text-muted-foreground">
                    , {dateFormat.format(c.nextDueAt)}
                  </span>
                </p>
              </li>
            );
          })}
        </ol>
      </section>

      <StarvedOffer concepts={context.starved} reuseDays={context.reuseDays} />

      <Link href={context.exit.href} className={buttonVariants({ size: "lg" })}>
        {context.exit.label}
      </Link>
    </div>
  );
}
