import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Breadcrumbs, type Crumb } from "@/components/breadcrumbs";
import { StatusPill } from "@/components/coach/status-pill";
import { Section } from "@/components/page-section";
import { settled } from "@/lib/settled";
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
    return (
      <ReviewRunner
        sessionId={view.id}
        items={items}
        initialSummary={view.summary}
        rules={challengeRules()}
        title={topic ? `Review: ${topic.title}` : "Review"}
        exit={{ href: "/", label: "Exit review" }}
        context={{
          starved: starvedOf(queue),
          reuseDays: config.review.reuseMinDays,
          exit: topic
            ? { href: `/topics/${topic.id}#mastery`, label: `Back to ${topic.title}` }
            : { href: "/", label: "Back to Today" },
          timeZone,
        }}
      />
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
        { label: "Topics", href: "/topics" },
        { label: topic.title, href: `/topics/${topic.id}` },
        { label: "Review" },
      ]
    : [{ label: "Today", href: "/" }, { label: "Review" }];
  const canStart = queue.dueCount > 0 && !allStarved;

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="reveal space-y-3">
        <Breadcrumbs items={crumbs} />
        <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] sm:text-5xl">
          {topic ? `Review: ${topic.title}` : "Review"}
        </h1>
      </header>

      <section
        aria-labelledby="due-summary"
        className="reveal flex flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgb(23_32_30/0.04)] sm:flex-row sm:items-center sm:gap-5 sm:p-[1.375rem]"
        style={{ "--i": 1 } as React.CSSProperties}
      >
        <div className="min-w-0 flex-1">
          <p className="text-[0.8125rem] font-bold text-primary">
            {queue.dueCount > 0 ? `Due today: ${queue.dueCount}` : "Review"}
          </p>
          <h2
            id="due-summary"
            className="mt-1 text-[1.3125rem] leading-snug font-bold tracking-[-0.015em]"
          >
            {queue.enrolledCount === 0
              ? "Nothing to review yet."
              : queue.dueCount > 0
                ? `${dueHeadline(queue.dueCount, queue.estimatedMinutes)}.`
                : "Nothing due."}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {queue.enrolledCount === 0
              ? "When you pass a module's assessment its concepts join the review, each scheduled for the day you are likely to start forgetting it."
              : queue.dueCount > 0
                ? "From memory, one question at a time. Every answer moves that concept's next review."
                : queue.nextDueAt
                  ? `Next review ${nextReviewDay(queue.nextDueAt, now, timeZone)}.`
                  : "Nothing is scheduled."}
          </p>
          {debt ? (
            <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-status-action">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-status-action" />
              <span>
                <span className="sr-only">Review debt: </span>
                {debt}
              </span>
            </p>
          ) : null}
        </div>
        {canStart ? (
          <div className="shrink-0">
            <StartReview topicId={topic?.id} openSessionId={queue.openSessionId} />
          </div>
        ) : null}
      </section>

      {queue.dueCount > 0 ? (
        <Section plain anchor="due" title="Due today" aside={plural(queue.dueCount, "concept")}>
          <ol className="flex flex-col gap-2">
            {queue.due.map((c) => {
              const late = -localDaysBetween(now, c.dueAt, timeZone);
              return (
                <li
                  key={c.conceptId}
                  className="flex flex-col gap-1 rounded-[0.875rem] border border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[0.9375rem] leading-snug font-semibold">{c.name}</p>
                    <p className="text-[0.8125rem] text-muted-foreground">
                      <Link
                        href={`/topics/${c.topicId}/modules/${c.moduleId}`}
                        className="hover:text-foreground hover:underline"
                      >
                        Module {c.modulePosition}, {c.moduleTitle}
                      </Link>
                      {topic ? null : <>, {c.topicTitle}</>}
                    </p>
                  </div>
                  {c.needsWork ? (
                    <StatusPill status="needs-work" />
                  ) : c.overdue ? (
                    <StatusPill status="not-yet" label={`Overdue ${plural(late, "day")}`} />
                  ) : (
                    <StatusPill status="open" label="Due today" />
                  )}
                </li>
              );
            })}
          </ol>
        </Section>
      ) : null}

      <StarvedOffer concepts={starvedOf(queue)} reuseDays={config.review.reuseMinDays} />

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-1 text-sm font-semibold">
        <Link href="/progress" className="text-primary hover:text-primary-hover hover:underline">
          See the mastery heatmap
        </Link>
        <Link
          href={topic ? `/topics/${topic.id}` : "/"}
          className="text-muted-foreground hover:text-foreground hover:underline"
        >
          {topic ? `Back to ${topic.title}` : "Back to Today"}
        </Link>
      </div>
    </div>
  );
}
