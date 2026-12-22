import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Meter } from "@/components/coach/meter";
import { buttonVariants } from "@/components/ui/button";
import { plural } from "@/lib/format";
import { minutesLabel } from "@/lib/review";
import type { TodayStep, TodayStepKind } from "@/lib/today-plan";
import { cn } from "@/lib/utils";
import type { LearnItem } from "@/server/services/learn";

/** What kind of thing a step is, in the "Next up · Review" eyebrow and each queue row. */
export const STEP_KIND_LABEL: Record<TodayStepKind, string> = {
  review: "Review",
  continue: "Keep going",
  refresher: "Refresher",
  "start-course": "New course",
  "review-draft": "Program draft",
  "review-replan": "Plan check",
  project: "Project",
  "watch-lesson": "Companion",
  "add-topic": "Learn",
};

/** The step's own label if it has one ("Final project"), else its kind's. */
export const stepKindLabel = (step: Pick<TodayStep, "kind" | "kindLabel">): string =>
  step.kindLabel ?? STEP_KIND_LABEL[step.kind];

/**
 * "About 6 min" for a step that takes time; null for one that is only waiting, and for a review,
 * whose detail line already opens with its own estimate.
 */
export function stepMinutes(step: Pick<TodayStep, "kind" | "minutes">): string | null {
  if (step.minutes <= 0 || step.kind === "review") return null;
  return minutesLabel(step.minutes)
    .replace(/^about/, "About")
    .replace(/minutes?$/, "min");
}

/** Sets the `.reveal` stagger index, so the hero, queue and aside land in reading order. */
export const revealAt = (i: number) => ({ "--i": i }) as React.CSSProperties;

type NextUpProps = {
  step: TodayStep;
  title: React.ReactNode;
  /** A client button that replaces the plain link (the one-press review start). */
  actionSlot?: React.ReactNode;
};

/** The one thing to do now: the agenda's lead card, larger than everything after it. */
export function NextUp({ step, title, actionSlot }: NextUpProps) {
  const minutes = stepMinutes(step);
  return (
    <section
      aria-labelledby="next-up-heading"
      className="reveal relative overflow-hidden rounded-[1.75rem] border border-border bg-card p-6 shadow-[0_1px_2px_rgb(23_32_30/0.04),0_24px_48px_-32px_rgb(15_118_110/0.35)] sm:p-8"
      style={revealAt(1)}
    >
      {/* A faint arc in the accent: depth without a gradient wash behind the words. */}
      <span
        aria-hidden
        className="pointer-events-none absolute -top-24 -right-24 size-64 rounded-full border-[28px] border-teal-soft"
      />
      <div className="relative flex flex-col gap-3">
        <p className="text-[0.8125rem] font-semibold tracking-[0.04em] text-primary uppercase">
          Next up <span aria-hidden>·</span> {stepKindLabel(step)}
        </p>
        <h2
          id="next-up-heading"
          className="max-w-[34rem] text-[1.75rem] leading-[1.12] font-extrabold tracking-[-0.025em] text-balance sm:text-[2.125rem]"
        >
          {title}
        </h2>
        <p className="max-w-[38rem] text-[1.0625rem] text-muted-foreground">
          {step.detail}
          {minutes ? (
            <>
              {" "}
              <span className="font-semibold whitespace-nowrap text-foreground">{minutes}</span>
            </>
          ) : null}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {actionSlot ??
            (step.href && step.actionLabel ? (
              <Link href={step.href} className={buttonVariants({ size: "lg" })}>
                {step.actionLabel}
                <ArrowRight aria-hidden data-icon="inline-end" />
              </Link>
            ) : null)}
        </div>
      </div>
    </section>
  );
}

type AgendaPanelProps = {
  headline: string;
  body: string;
  /** solid: the empty account's one way forward. quiet: caught up, Learn is only a suggestion. */
  tone: "solid" | "quiet";
  link: { href: string; label: string };
};

/**
 * The agenda with nothing to press: an empty account ("Nothing on the agenda yet") or a caught-up
 * day. It holds the page's h1, because there is no separate headline above it.
 */
export function AgendaPanel({ headline, body, tone, link }: AgendaPanelProps) {
  return (
    <section
      aria-labelledby="today-heading"
      className={cn(
        "reveal flex flex-col gap-3 rounded-[1.75rem] p-6 sm:p-8",
        tone === "solid"
          ? "border border-border bg-card shadow-[0_1px_2px_rgb(23_32_30/0.04)]"
          : "border-[1.5px] border-dashed border-locked",
      )}
      style={revealAt(1)}
    >
      <h1
        id="today-heading"
        className="text-[2rem] leading-[1.08] font-extrabold tracking-[-0.03em] text-balance sm:text-[2.5rem]"
      >
        {headline}
      </h1>
      <p className="max-w-[36rem] text-[1.0625rem] text-muted-foreground">{body}</p>
      <div className="mt-2">
        {tone === "solid" ? (
          <Link href={link.href} className={buttonVariants({ size: "lg" })}>
            {link.label}
            <ArrowRight aria-hidden data-icon="inline-end" />
          </Link>
        ) : (
          <Link
            href={link.href}
            className="inline-flex items-center gap-1.5 rounded-sm text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {link.label}
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        )}
      </div>
    </section>
  );
}

/** What In motion needs from a Learn row. */
export type InMotionItem = Pick<
  LearnItem,
  "id" | "kind" | "title" | "href" | "total" | "mastered" | "share" | "watched"
>;

export const IN_MOTION_LIMIT = 3;

function masteredWords(item: InMotionItem): string {
  if (item.kind === "companion") {
    const { done, total } = item.watched ?? { done: item.mastered, total: item.total };
    return `${done} of ${plural(total, "lesson")} watched`;
  }
  return item.kind === "program"
    ? `${item.mastered} of ${plural(item.total, "course")} completed`
    : `${item.mastered} of ${plural(item.total, "module")} mastered`;
}

const KIND_PREFIX: Record<InMotionItem["kind"], string> = {
  program: "Program: ",
  companion: "Companion: ",
  topic: "Topic: ",
};

const METER_LABEL: Record<InMotionItem["kind"], string> = {
  program: "courses completed",
  companion: "lessons watched",
  topic: "mastered",
};

/** Up to three programs or topics with their mastered share, then a link to the rest in Learn. */
export function InMotion({ items }: { items: InMotionItem[] }) {
  const shown = items.slice(0, IN_MOTION_LIMIT);
  return (
    <section
      aria-labelledby="in-motion-heading"
      className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-[1.375rem]"
    >
      <h2 id="in-motion-heading" className="text-[0.8125rem] font-semibold text-muted-foreground">
        In motion
      </h2>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing started yet.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {shown.map((item) => {
            const pct = Math.round(item.share * 100);
            return (
              <li key={`${item.kind}-${item.id}`} className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-3">
                  <Link
                    href={item.href}
                    className="min-w-0 truncate rounded-sm text-[0.9375rem] font-bold tracking-[-0.01em] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <span className="sr-only">{KIND_PREFIX[item.kind]}</span>
                    {item.title}
                  </Link>
                  <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                    {item.total === 0 ? "No path yet" : `${pct}%`}
                  </span>
                </div>
                <Meter
                  value={item.share}
                  label={`${item.title} ${METER_LABEL[item.kind]}`}
                  valueText={item.total === 0 ? "No path yet" : masteredWords(item)}
                />
              </li>
            );
          })}
        </ul>
      )}
      <Link
        href="/learn"
        className="inline-flex items-center gap-1.5 self-start rounded-sm text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Everything in Learn
        <ArrowRight aria-hidden className="size-4" />
      </Link>
    </section>
  );
}
