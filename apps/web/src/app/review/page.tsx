import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Breadcrumbs, type Crumb } from "@/components/breadcrumbs";
import { settled } from "@/components/notebook-section";
import { ReviewRunner, type ReviewRunnerItem } from "@/components/review/review-runner";
import type { SummaryContext } from "@/components/review/review-summary";
import { StarvedOffer } from "@/components/review/starved-offer";
import { StartReview } from "@/components/review/start-review";
import { getConfig } from "@/config";
import { challengeRules } from "@/lib/challenge-rules";
import { plural } from "@/lib/format";
import { debtLine, dueHeadline, localDaysBetween, nextReviewDay, reviewHref } from "@/lib/review";
import { ServiceError } from "@/server/errors";
import { richItem, richResult, topicCodeLang, type CodeLang } from "@/server/highlight";
import { getConceptMap } from "@/server/services/generation";
import {
  getReviewQueue,
  getReviewSession,
  type ReviewQueue,
  type ReviewSessionView,
} from "@/server/services/review";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Review" };

type ReviewPageProps = { searchParams: Promise<{ session?: string; topic?: string }> };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

async function loadSession(sessionId: string): Promise<ReviewSessionView | null> {
  try {
    return await getReviewSession(sessionId);
  } catch (error) {
    if (error instanceof ServiceError && (error.code === "not_found" || error.code === "invalid"))
      return null;
    throw error;
  }
}

/** Per topic in the session: its code language and concept names (for "You showed ..."). */
async function topicFacts(topicIds: string[]) {
  const entries = await Promise.all(
    topicIds.map(async (id) => {
      const [topic, map] = await Promise.all([
        getTopic(id),
        settled(getConceptMap(id), "concept names"),
      ]);
      return [
        id,
        {
          lang: topic ? topicCodeLang(topic) : ("text" as CodeLang),
          names: new Map(map?.concepts.map((c) => [c.slug, c.name]) ?? []),
        },
      ] as const;
    }),
  );
  return new Map(entries);
}

/** Learner views decorated for the runner: highlighted prompt, program and any past result. */
async function runnerItems(view: ReviewSessionView): Promise<ReviewRunnerItem[]> {
  const facts = await topicFacts([...new Set(view.items.map((i) => i.topic.id))]);
  return view.items.map((entry) => {
    const { lang, names } = facts.get(entry.topic.id)!;
    const opts = { fallbackLang: lang };
    const codeLang = entry.view.code ? { codeLang: entry.view.code.language } : {};
    return {
      ...entry.view,
      activityId: entry.activityId,
      position: entry.position,
      conceptNames: entry.view.concepts.map((slug) => ({
        slug,
        name: slug === entry.concept.slug ? entry.concept.name : (names.get(slug) ?? slug),
      })),
      rich: richItem(entry.view, opts),
      itemId: entry.itemId,
      concept: entry.concept,
      module: entry.module,
      topic: entry.topic,
      result: entry.result
        ? { ...entry.result, rich: richResult(entry.result, { ...opts, ...codeLang }) }
        : null,
    };
  });
}

function starvedOf(queue: ReviewQueue | null): SummaryContext["starved"] {
  return (queue?.starved ?? []).map((c) => ({
    conceptId: c.conceptId,
    name: c.name,
    moduleId: c.moduleId,
  }));
}

export default async function ReviewPage(props: ReviewPageProps) {
  const params = await props.searchParams;
  const sessionId = first(params.session);
  const topicParam = first(params.topic);
  const now = new Date();
  const config = getConfig();
  const timeZone = config.timezone;

  if (sessionId) {
    const view = await loadSession(sessionId);
    if (!view) notFound();
    const [items, queue, topic] = await Promise.all([
      runnerItems(view),
      settled(
        getReviewQueue({ topicId: view.topicId ?? undefined, clock: () => now }),
        "review queue",
      ),
      view.topicId ? getTopic(view.topicId) : Promise.resolve(null),
    ]);
    const crumbs: Crumb[] = topic
      ? [
          { label: "All topics", href: "/" },
          { label: topic.title, href: `/topics/${topic.id}` },
          { label: "Review" },
        ]
      : [{ label: "All topics", href: "/" }, { label: "Review" }];
    return (
      <div className="space-y-10">
        <Breadcrumbs items={crumbs} />
        <header className="reveal space-y-1">
          <h1 className="font-display text-4xl tracking-[-0.025em] sm:text-5xl">
            {topic ? `Review: ${topic.title}` : "Review"}
          </h1>
          <p className="text-muted-foreground italic">
            From memory, one card at a time. Every answer moves that concept&apos;s next review.
          </p>
        </header>
        <ReviewRunner
          sessionId={view.id}
          items={items}
          initialSummary={view.summary}
          rules={challengeRules()}
          context={{
            starved: starvedOf(queue),
            reuseDays: config.review.reuseMinDays,
            exit: topic
              ? { href: `/topics/${topic.id}#mastery`, label: `Back to ${topic.title}` }
              : { href: "/", label: "Back to all topics" },
            timeZone,
          }}
        />
      </div>
    );
  }

  const topic = topicParam ? await getTopic(topicParam) : null;
  if (topicParam && !topic) notFound();
  const queue = await getReviewQueue({ topicId: topic?.id, clock: () => now });
  if (queue.openSessionId) redirect(reviewHref({ sessionId: queue.openSessionId }));

  const debt = debtLine(queue.debt);
  const allStarved = queue.dueCount > 0 && queue.starved.length === queue.dueCount;
  const crumbs: Crumb[] = topic
    ? [
        { label: "All topics", href: "/" },
        { label: topic.title, href: `/topics/${topic.id}` },
        { label: "Review" },
      ]
    : [{ label: "All topics", href: "/" }, { label: "Review" }];

  return (
    <div className="space-y-10">
      <Breadcrumbs items={crumbs} />
      <header className="reveal space-y-2">
        <h1 className="font-display text-4xl tracking-[-0.025em] sm:text-5xl">
          {topic ? `Review: ${topic.title}` : "Review"}
        </h1>
        {queue.enrolledCount === 0 ? (
          <p className="max-w-prose text-lg text-muted-foreground italic">
            Nothing to review yet. When you pass a module&apos;s assessment its concepts join the
            review, each scheduled for the day you are likely to start forgetting it.
          </p>
        ) : queue.dueCount > 0 ? (
          <p className="font-display text-2xl leading-snug tracking-[-0.015em]">
            {dueHeadline(queue.dueCount, queue.estimatedMinutes)}.
          </p>
        ) : (
          <p className="font-display text-2xl leading-snug tracking-[-0.015em] italic">
            Nothing due.
            {queue.nextDueAt
              ? ` Next review ${nextReviewDay(queue.nextDueAt, now, timeZone)}.`
              : ""}
          </p>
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
      </header>

      {queue.dueCount > 0 ? (
        <section aria-labelledby="due-heading" className="reveal space-y-4">
          <h2
            id="due-heading"
            className="font-mono text-xs tracking-wide text-muted-foreground uppercase"
          >
            Due today · {queue.dueCount}
          </h2>
          <ol className="divide-y divide-border border-y border-border">
            {queue.due.map((c) => {
              const late = -localDaysBetween(now, c.dueAt, timeZone);
              return (
                <li
                  key={c.conceptId}
                  className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:gap-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-lg leading-snug">{c.name}</p>
                    <p className="text-sm text-muted-foreground">
                      <Link
                        href={`/topics/${c.topicId}/modules/${c.moduleId}`}
                        className="hover:text-foreground hover:underline"
                      >
                        Module {c.modulePosition}, {c.moduleTitle}
                      </Link>
                      {topic ? null : <> · {c.topicTitle}</>}
                    </p>
                  </div>
                  <p className="shrink-0 font-mono text-[0.72rem] tracking-wide uppercase">
                    {c.needsWork ? (
                      <span className="text-margin">Needs work</span>
                    ) : c.overdue ? (
                      <span className="text-status-action">Overdue {plural(late, "day")}</span>
                    ) : (
                      <span className="text-muted-foreground">Due today</span>
                    )}
                  </p>
                </li>
              );
            })}
          </ol>
          {allStarved ? null : (
            <StartReview topicId={topic?.id} openSessionId={queue.openSessionId} />
          )}
        </section>
      ) : null}

      <StarvedOffer concepts={starvedOf(queue)} reuseDays={config.review.reuseMinDays} />

      <Link
        href={topic ? `/topics/${topic.id}` : "/"}
        className="inline-block underline decoration-margin underline-offset-4 hover:decoration-2"
      >
        {topic ? `Back to ${topic.title}` : "Back to all topics"}
      </Link>
    </div>
  );
}
