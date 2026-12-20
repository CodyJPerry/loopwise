import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StartReview } from "@/components/review/start-review";
import { debtLine, dueHeadline, nextReviewDay, reviewHref } from "@/lib/review";
import { plural } from "@/lib/format";
import type { ReviewQueue } from "@/server/services/review";

const PREVIEW_COUNT = 4;

/** A rubber date stamp, the slip's one flourish: the day this queue belongs to. */
function DateStamp({ now, timeZone }: { now: Date; timeZone: string }) {
  const day = new Intl.DateTimeFormat("en", { timeZone, weekday: "short" }).format(now);
  const date = new Intl.DateTimeFormat("en", { timeZone, day: "numeric", month: "short" }).format(
    now,
  );
  return (
    <span
      aria-hidden
      className="absolute top-4 right-4 hidden rotate-[-5deg] rounded-sm border-2 border-margin/70 px-2 py-0.5 text-center font-mono leading-tight text-margin/80 uppercase sm:block"
    >
      <span className="block text-[0.6rem] tracking-[0.2em]">{day}</span>
      <span className="block text-sm tracking-[0.08em]">{date}</span>
    </span>
  );
}

type ReviewPanelProps = {
  queue: ReviewQueue;
  now: Date;
  timeZone: string;
  /** Scopes the button and wording to one topic. */
  topicId?: string;
};

/**
 * "Today's review", first on the home page. Hidden entirely until a concept is enrolled (a module
 * has been passed), so a new learner never sees an empty review promise.
 */
export function ReviewPanel({ queue, now, timeZone, topicId }: ReviewPanelProps) {
  if (queue.enrolledCount === 0) return null;
  const debt = debtLine(queue.debt);
  const allStarved = queue.dueCount > 0 && queue.starved.length === queue.dueCount;
  const preview = queue.due.slice(0, PREVIEW_COUNT);
  const more = queue.dueCount - preview.length;

  return (
    <section
      aria-labelledby="review-heading"
      className="reveal relative overflow-hidden rounded-md border border-foreground/15 bg-card/80 px-5 pt-5 pb-6 shadow-[0_1px_0_rgb(0_0_0/0.03),0_12px_32px_-20px_rgb(30_30_40/0.35)] sm:px-7"
    >
      {/* Ruled like an index card: one red header rule. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-[3.1rem] h-px bg-margin/45"
      />
      <DateStamp now={now} timeZone={timeZone} />
      <h2
        id="review-heading"
        className="relative font-mono text-[0.7rem] tracking-[0.14em] text-margin uppercase"
      >
        Today&apos;s review
      </h2>

      <div className="relative mt-7 space-y-3">
        {queue.dueCount > 0 ? (
          <>
            <p className="font-display text-3xl leading-tight tracking-[-0.02em] text-balance sm:pr-24">
              {dueHeadline(queue.dueCount, queue.estimatedMinutes)}
            </p>
            <p className="text-muted-foreground">
              {preview.map((c) => c.name).join(", ")}
              {more > 0 ? `, and ${more} more` : ""}.
            </p>
          </>
        ) : (
          <>
            <p className="font-display text-3xl leading-tight tracking-[-0.02em] italic">
              Nothing due.
              {queue.nextDueAt ? (
                <span className="not-italic">
                  {" "}
                  Next review {nextReviewDay(queue.nextDueAt, now, timeZone)}.
                </span>
              ) : null}
            </p>
            {queue.reviewedToday > 0 ? (
              <p className="text-muted-foreground">
                You reviewed {plural(queue.reviewedToday, "concept")} today.
              </p>
            ) : null}
          </>
        )}

        {debt ? (
          <p className="flex items-baseline gap-2 font-mono text-[0.78rem] tracking-wide">
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-status-action" />
            <span>
              <span className="sr-only">Review debt: </span>
              {debt}
            </span>
          </p>
        ) : null}

        {queue.dueCount > 0 ? (
          <div className="pt-2">
            {allStarved ? (
              <Link
                href={reviewHref({ topicId })}
                className={buttonVariants({ size: "lg", className: "px-5" })}
              >
                See what is due →
              </Link>
            ) : (
              <StartReview topicId={topicId} openSessionId={queue.openSessionId} />
            )}
          </div>
        ) : queue.openSessionId ? (
          <div className="pt-2">
            <StartReview topicId={topicId} openSessionId={queue.openSessionId} />
          </div>
        ) : null}
      </div>
    </section>
  );
}
