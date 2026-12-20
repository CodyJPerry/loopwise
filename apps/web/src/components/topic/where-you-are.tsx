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

const TONE_DOT: Record<NextStep["tone"], string> = {
  busy: "bg-status-busy",
  action: "bg-status-action",
  ready: "bg-status-ready",
  idle: "bg-foreground/40",
};

/** One tick per module: where the learner is in the whole path, at a glance. */
function PathTicks({ modules, currentId }: { modules: StripModule[]; currentId?: string }) {
  return (
    <span aria-hidden className="flex items-center gap-1">
      {modules.map((m) => (
        <span
          key={m.id}
          className={cn(
            "h-1.5 rounded-full",
            m.id === currentId ? "w-6 bg-foreground" : "w-3",
            m.id !== currentId &&
              (m.state === "mastered"
                ? "bg-status-ready"
                : m.state === "open"
                  ? "bg-foreground/45"
                  : "bg-foreground/12"),
          )}
        />
      ))}
    </span>
  );
}

function Frame({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <section
      aria-labelledby="where-heading"
      className="reveal relative rounded-md border border-foreground/15 bg-card/80 px-5 pt-6 pb-6 shadow-[0_1px_0_rgb(0_0_0/0.03),0_12px_32px_-18px_rgb(30_30_40/0.35)] sm:px-7"
      style={{ "--i": 1 } as React.CSSProperties}
    >
      {/* A bookmark ribbon: this panel is where the notebook falls open. */}
      <span
        aria-hidden
        className="absolute -top-1.5 right-7 h-10 w-4 bg-margin [clip-path:polygon(0_0,100%_0,100%_100%,50%_78%,0_100%)]"
      />
      <h2
        id="where-heading"
        className="mb-3 font-mono text-[0.7rem] tracking-[0.14em] text-margin uppercase"
      >
        {label}
      </h2>
      {children}
    </section>
  );
}

/** Today's due reviews in this topic, if any. */
export type WhereReview = { topicId: string; dueCount: number; estimatedMinutes: number };

/** A line under the main step: reviews due in this topic, linking to a topic-scoped session. */
function ReviewLine({ review }: { review: WhereReview | null | undefined }) {
  if (!review || review.dueCount === 0) return null;
  return (
    <p className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-dashed border-border pt-4">
      <span
        aria-hidden
        className="size-2 shrink-0 translate-y-[-1px] rounded-full bg-status-busy"
      />
      <span>{dueHeadline(review.dueCount, review.estimatedMinutes)}.</span>
      <Link
        href={reviewHref({ topicId: review.topicId })}
        className="underline decoration-margin underline-offset-4 hover:decoration-2"
      >
        Review now →
      </Link>
    </p>
  );
}

/** "Where am I and what do I do next?", answered first, under the topic title. */
export function WhereYouAre({ state, review }: { state: WhereState; review?: WhereReview | null }) {
  if (state.kind === "setup") {
    return (
      <Frame label="Get started">
        <p className="font-display text-3xl leading-tight tracking-[-0.02em]">{state.title}</p>
        <p className="mt-2 max-w-prose text-muted-foreground">{state.body}</p>
        <div className="mt-6">{state.children}</div>
      </Frame>
    );
  }

  if (state.kind === "mastered") {
    return (
      <Frame label="Where you are">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-xs text-muted-foreground">
            {state.total} of {state.total} modules mastered
          </span>
          <PathTicks modules={state.modules} />
        </div>
        <p className="mt-3 font-display text-3xl leading-tight tracking-[-0.02em] italic">
          Every module mastered.
        </p>
        <p className="mt-2 max-w-prose text-muted-foreground">
          Well done. What you learned stays mastered; revisit the weakest concepts now and then so
          it stays easy to recall.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          <Link
            href={`/topics/${state.topicId}#mastery`}
            className={buttonVariants({ size: "lg", className: "px-5" })}
          >
            Review your weakest concepts →
          </Link>
          <Link
            href={`/topics/${state.topicId}/modules/${state.firstModuleId}`}
            className="underline decoration-margin underline-offset-4"
          >
            Start again from module 1
          </Link>
        </div>
        <ReviewLine review={review} />
      </Frame>
    );
  }

  const { module, total } = state;
  const moduleHref = state.kind === "module" ? null : state.href;
  return (
    <Frame label="Where you are">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono text-xs text-muted-foreground">
          Module {module.position} of {total}
        </span>
        <PathTicks modules={state.modules} currentId={module.id} />
      </div>
      <p className="mt-3 font-display text-3xl leading-tight tracking-[-0.02em] text-balance sm:text-[2.1rem]">
        {module.title}
      </p>
      <p className="mt-1.5 max-w-prose text-muted-foreground italic">{module.goal}</p>

      {state.kind === "module" ? (
        <>
          <p className="mt-4 flex items-baseline gap-2.5" aria-live="polite">
            <span
              aria-hidden
              className={cn(
                "size-2 shrink-0 translate-y-[-1px] rounded-full",
                TONE_DOT[state.step.tone],
              )}
            />
            <span>{state.step.status}.</span>
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link
              href={state.step.href}
              className={buttonVariants({ size: "lg", className: "px-5" })}
            >
              {state.step.action} →
            </Link>
            {state.step.href.split("#")[0] !== state.moduleHref ? (
              <Link
                href={state.moduleHref}
                className="underline decoration-margin underline-offset-4"
              >
                Module page
              </Link>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <ul className="mt-4 list-disc space-y-0.5 pl-5 text-muted-foreground marker:text-margin">
            {state.reasons.map((r) => (
              <li key={r}>{r}.</li>
            ))}
          </ul>
          <div className="mt-5">
            <Link
              href={moduleHref ?? "#"}
              className={buttonVariants({ size: "lg", className: "px-5" })}
            >
              See what opens it →
            </Link>
          </div>
        </>
      )}
      <ReviewLine review={review} />
    </Frame>
  );
}
