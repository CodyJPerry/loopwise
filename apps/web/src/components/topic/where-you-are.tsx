import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { dueHeadline, reviewHref } from "@/lib/review";
import type { NextStep } from "@/lib/next-step";
import type { ModuleState } from "@/server/progress/rules";

type StripModule = { id: string; position: number; state: ModuleState };

export type WhereState =
  | {
      kind: "module";
      module: { id: string; position: number; title: string; goal: string };
      moduleHref: string;
      total: number;
      step: NextStep;
      modules: StripModule[];
      /** Concepts in the current module that meet the mastery rule, for the path row. */
      readiness?: { ready: number; total: number };
    }
  | {
      kind: "blocked";
      module: { id: string; position: number; title: string; goal: string };
      total: number;
      reasons: string[];
      href: string;
      modules: StripModule[];
    }
  | {
      kind: "mastered";
      total: number;
      topicId: string;
      firstModuleId: string;
      modules: StripModule[];
    }
  | { kind: "setup"; title: string; body: string; children: React.ReactNode };

/** Today's due reviews in this topic, if any. */
export type WhereReview = { topicId: string; dueCount: number; estimatedMinutes: number };

const textLink = "font-semibold text-primary hover:text-primary-hover hover:underline";

/** The Continue card: a teal kicker, one bold line, a muted detail and one primary button. */
function Card({
  kicker,
  title,
  detail,
  action,
  footer,
  children,
}: {
  kicker: string;
  title: string;
  detail?: React.ReactNode;
  action?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby="where-heading"
      className="reveal rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgb(23_32_30/0.04)] sm:p-[1.375rem]"
      style={{ "--i": 1 } as React.CSSProperties}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
        <div className="min-w-0 flex-1">
          <p className="text-[0.8125rem] font-bold text-primary">{kicker}</p>
          <h2
            id="where-heading"
            className="mt-1 text-[1.3125rem] leading-snug font-bold tracking-[-0.015em] text-balance"
          >
            {title}
          </h2>
          {detail ? <div className="mt-1 text-sm text-muted-foreground">{detail}</div> : null}
        </div>
        {action ? <div className="flex shrink-0 flex-wrap items-center gap-3">{action}</div> : null}
      </div>
      {children ? <div className="mt-5">{children}</div> : null}
      {footer}
    </section>
  );
}

/** A footer line: reviews due in this topic, linking to a topic-scoped session. */
function ReviewLine({ review }: { review: WhereReview | null | undefined }) {
  if (!review || review.dueCount === 0) return null;
  return (
    <p className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-4 text-sm">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-status-busy" />
      <span>{dueHeadline(review.dueCount, review.estimatedMinutes)}.</span>
      <Link href={reviewHref({ topicId: review.topicId })} className={textLink}>
        Review now
      </Link>
    </p>
  );
}

const primaryButton = buttonVariants({ size: "lg" });

/** "What do I do next in this topic?", answered first, under the topic title. */
export function WhereYouAre({
  state,
  review,
  topicTitle,
}: {
  state: WhereState;
  review?: WhereReview | null;
  topicTitle: string;
}) {
  if (state.kind === "setup") {
    return (
      <Card kicker="Get started" title={state.title} detail={state.body}>
        {state.children}
      </Card>
    );
  }

  if (state.kind === "mastered") {
    return (
      <Card
        kicker={`${state.total} of ${state.total} modules mastered`}
        title="Every module mastered."
        detail="What you learned stays mastered. Revisit the weakest concepts now and then so it stays easy to recall."
        action={
          <>
            <Link href={`/topics/${state.topicId}#mastery`} className={primaryButton}>
              Review your weakest concepts
            </Link>
            <Link
              href={`/topics/${state.topicId}/modules/${state.firstModuleId}`}
              className={cn(textLink, "text-sm")}
            >
              Start again from module 1
            </Link>
          </>
        }
        footer={<ReviewLine review={review} />}
      />
    );
  }

  const { module, total } = state;
  const kicker = `Next in ${topicTitle}, module ${module.position} of ${total}`;

  if (state.kind === "blocked") {
    return (
      <Card
        kicker={kicker}
        title={module.title}
        detail={
          <ul className="space-y-0.5">
            {state.reasons.map((r) => (
              <li key={r}>{r}.</li>
            ))}
          </ul>
        }
        action={
          <Link href={state.href} className={primaryButton}>
            See what opens it
          </Link>
        }
        footer={<ReviewLine review={review} />}
      />
    );
  }

  const offModulePage = state.step.href.split("#")[0] !== state.moduleHref;
  return (
    <Card
      kicker={kicker}
      title={module.title}
      detail={
        <p aria-live="polite">
          {state.step.status}.
          {offModulePage ? (
            <>
              {" "}
              <Link href={state.moduleHref} className={textLink}>
                Module page
              </Link>
            </>
          ) : null}
        </p>
      }
      action={
        <Link href={state.step.href} className={primaryButton}>
          {state.step.action}
        </Link>
      }
      footer={<ReviewLine review={review} />}
    />
  );
}
