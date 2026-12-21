import { StepCard, type StepEmphasis } from "@/components/coach/step-card";
import { WeekChart } from "@/components/coach/week-chart";
import { InlineMarkdown } from "@/components/lesson/lesson-body";
import { SectionError } from "@/components/page-section";
import { StartReview } from "@/components/review/start-review";
import { WatchActions } from "@/components/today/watch-actions";
import {
  AgendaPanel,
  IN_MOTION_LIMIT,
  InMotion,
  NextUp,
  STEP_KIND_LABEL,
  revealAt,
  stepMinutes,
  type InMotionItem,
} from "@/components/today/agenda";
import { plural } from "@/lib/format";
import { settled } from "@/lib/settled";
import { hasLearning, planToday, type TodayPlan, type TodayStep } from "@/lib/today-plan";
import { getWeeklyStudy } from "@/server/services/study";
import { getLearnHub } from "@/server/services/learn";
import { getTodayPlanInput } from "@/server/services/today";

export const dynamic = "force-dynamic";

/**
 * The agenda, split the way the page shows it. Adding content lives in Learn, so the add-topic
 * step is never a numbered step: it only supplies the link for the empty and caught-up panels.
 */
function splitAgenda(plan: TodayPlan) {
  const agenda = plan.steps.filter((s) => s.kind !== "add-topic");
  const leadIndex = agenda.findIndex((s) => s.href !== null);
  return {
    lead: agenda[leadIndex] ?? null,
    queue: agenda.filter((_, i) => i !== leadIndex),
    toLearn: plan.steps.find((s) => s.kind === "add-topic") ?? null,
  };
}

/**
 * Steps whose action is not a plain link: a due review starts its session in one press from the
 * lead card, and a lesson to watch gets an external Watch link plus Mark watched, wherever it sits.
 */
function actionSlotFor(step: TodayStep, place: "lead" | "queue") {
  if (step.kind === "watch-lesson" && step.watch && step.href) {
    return (
      <WatchActions
        lessonId={step.watch.lessonId}
        lessonTitle={step.watch.lessonTitle}
        url={step.href}
        tone={place}
      />
    );
  }
  if (place !== "lead" || step.kind !== "review" || !step.href) return undefined;
  const sessionId = new URL(step.href, "http://local").searchParams.get("session");
  return <StartReview openSessionId={sessionId} />;
}

/** Queue rows after the lead: outlined buttons, or a dashed card when there is nothing to press. */
const queueEmphasis = (step: TodayStep): StepEmphasis =>
  step.href === null ? "later" : "secondary";

export default async function TodayPage() {
  const now = new Date();
  const clock = () => now;
  const [input, study] = await Promise.all([
    settled(getTodayPlanInput({ clock }), "today plan"),
    settled(getWeeklyStudy({ clock }), "weekly study"),
  ]);
  const plan = input ? planToday(input) : null;

  if (!plan) {
    return (
      <section aria-labelledby="today-heading" className="space-y-6">
        <h1 id="today-heading" className="text-[2.5rem] font-extrabold tracking-[-0.035em]">
          Today
        </h1>
        <SectionError what="plan for today" />
      </section>
    );
  }

  const { lead, queue, toLearn } = splitAgenda(plan);
  const learnLink = {
    href: toLearn?.href ?? "/learn",
    label: toLearn?.actionLabel ?? "Add something to learn",
  };

  // An empty account gets one panel and nothing else: no week of zeros, no empty In motion.
  if (!hasLearning(input!) && !lead && queue.length === 0) {
    return (
      <div className="mx-auto max-w-[44rem] space-y-4">
        <p className="reveal text-[0.9375rem] font-medium text-muted-foreground">{plan.dayLabel}</p>
        <AgendaPanel headline={plan.headline} body={plan.subline} tone="solid" link={learnLink} />
      </div>
    );
  }

  const left = (lead ? 1 : 0) + queue.filter((s) => s.href !== null).length;
  // The hub reuses the plan input already read above, so its topic and program reads are not repeated.
  const hub = await settled(getLearnHub({ clock, plan: input! }), "learn hub");
  const inMotion: InMotionItem[] | null = hub ? hub.items.slice(0, IN_MOTION_LIMIT) : null;

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
      <div className="min-w-0 space-y-8">
        {lead ? (
          <>
            <header className="reveal space-y-3">
              <p className="text-[0.9375rem] font-medium text-muted-foreground">
                {plan.dayLabel}
                <span aria-hidden> · </span>
                <span className="sr-only">, </span>
                {plural(left, "thing")} left
              </p>
              <h1
                id="today-heading"
                className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] text-balance sm:text-[3.25rem]"
              >
                {plan.headline}
              </h1>
              <p className="max-w-[36rem] text-[1.0625rem] text-muted-foreground">{plan.subline}</p>
            </header>
            <NextUp
              step={lead}
              title={<InlineMarkdown text={lead.title} links={false} />}
              actionSlot={actionSlotFor(lead, "lead")}
            />
          </>
        ) : (
          <div className="space-y-4">
            <p className="reveal text-[0.9375rem] font-medium text-muted-foreground">
              {plan.dayLabel}
            </p>
            <AgendaPanel
              headline={plan.headline}
              body={plan.subline}
              tone="quiet"
              link={{ href: learnLink.href, label: "Start something new in Learn" }}
            />
          </div>
        )}

        {queue.length > 0 ? (
          <section aria-labelledby="queue-heading" className="space-y-3">
            <h2
              id="queue-heading"
              className="reveal text-[1.0625rem] font-bold tracking-[-0.01em]"
              style={revealAt(2)}
            >
              {lead ? "Then" : "Coming up"}
            </h2>
            <ol aria-labelledby="queue-heading" className="space-y-2.5">
              {queue.map((step, i) => (
                <StepCard
                  key={`${step.kind}-${i}`}
                  size="compact"
                  index={i + (lead ? 2 : 1)}
                  title={<InlineMarkdown text={step.title} links={false} />}
                  detail={
                    <>
                      <span className="font-semibold">{STEP_KIND_LABEL[step.kind]}</span>
                      <span aria-hidden> · </span>
                      <span className="sr-only">. </span>
                      {step.detail}
                    </>
                  }
                  aside={stepMinutes(step)}
                  emphasis={queueEmphasis(step)}
                  actionSlot={actionSlotFor(step, "queue")}
                  action={
                    step.href && step.actionLabel
                      ? { href: step.href, label: step.actionLabel }
                      : undefined
                  }
                  className="reveal"
                  style={revealAt(3 + i)}
                />
              ))}
            </ol>
          </section>
        ) : null}
      </div>

      <aside
        aria-label="This week and what is in motion"
        className="reveal flex flex-col gap-5"
        style={revealAt(2)}
      >
        {study ? (
          <WeekChart study={study} tone="panel" headingId="week-heading" />
        ) : (
          <SectionError what="weekly study time" />
        )}
        {inMotion ? <InMotion items={inMotion} /> : <SectionError what="what is in motion" />}
      </aside>
    </div>
  );
}
