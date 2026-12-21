import { StepCard, type StepEmphasis } from "@/components/coach/step-card";
import { WeekChart } from "@/components/coach/week-chart";
import { InlineMarkdown } from "@/components/lesson/lesson-body";
import { SectionError } from "@/components/page-section";
import { StartReview } from "@/components/review/start-review";
import { TopicGlance } from "@/components/topics/topic-index";
import { settled } from "@/lib/settled";
import { planToday, type TodayStep } from "@/lib/today-plan";
import { getWeeklyStudy } from "@/server/services/study";
import { getTodayPlanInput } from "@/server/services/today";
import { listTopicProgress, listTopics } from "@/server/services/topics";

export const dynamic = "force-dynamic";

/** The first step with a button leads; later buttons are outlined; no button means "later". */
function emphasisFor(steps: TodayStep[]): StepEmphasis[] {
  const primary = steps.findIndex((s) => s.href !== null);
  return steps.map((s, i) => (s.href === null ? "later" : i === primary ? "primary" : "secondary"));
}

/** A due review starts its session in one press, like the old home page did. */
function reviewSlot(step: TodayStep, emphasis: StepEmphasis) {
  if (step.kind !== "review" || emphasis !== "primary" || !step.href) return undefined;
  const sessionId = new URL(step.href, "http://local").searchParams.get("session");
  return <StartReview openSessionId={sessionId} />;
}

export default async function TodayPage() {
  const now = new Date();
  const clock = () => now;
  const [input, study, topics, progress] = await Promise.all([
    settled(getTodayPlanInput({ clock }), "today plan"),
    settled(getWeeklyStudy({ clock }), "weekly study"),
    settled(listTopics(), "topics"),
    settled(listTopicProgress(), "topic progress"),
  ]);
  const plan = input ? planToday(input) : null;
  const emphasis = plan ? emphasisFor(plan.steps) : [];

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
      <section aria-labelledby="today-heading" className="min-w-0">
        {plan ? (
          <>
            <header className="reveal mb-8 space-y-3">
              <p className="text-[0.9375rem] font-medium text-muted-foreground">{plan.dayLabel}</p>
              <h1
                id="today-heading"
                className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] text-balance sm:text-[3.25rem]"
              >
                {plan.headline}
              </h1>
              <p className="max-w-[36rem] text-[1.0625rem] text-muted-foreground">{plan.subline}</p>
            </header>
            <ol aria-label="Today's steps" className="space-y-3">
              {plan.steps.map((step, i) => {
                const e = emphasis[i]!;
                const slot = reviewSlot(step, e);
                return (
                  <StepCard
                    key={`${step.kind}-${i}`}
                    index={i + 1}
                    title={<InlineMarkdown text={step.title} links={false} />}
                    detail={step.detail}
                    emphasis={e}
                    actionSlot={slot}
                    action={
                      !slot && step.href && step.actionLabel
                        ? { href: step.href, label: step.actionLabel }
                        : undefined
                    }
                    className="reveal"
                  />
                );
              })}
            </ol>
          </>
        ) : (
          <>
            <h1
              id="today-heading"
              className="mb-6 text-[2.5rem] font-extrabold tracking-[-0.035em]"
            >
              Today
            </h1>
            <SectionError what="plan for today" />
          </>
        )}
      </section>

      <aside aria-label="This week and your topics" className="flex flex-col gap-5">
        {study ? (
          <WeekChart study={study} tone="panel" headingId="week-heading" />
        ) : (
          <SectionError what="weekly study time" />
        )}
        {topics && progress ? (
          <TopicGlance topics={topics} progress={progress} now={now} />
        ) : (
          <SectionError what="topic list" />
        )}
      </aside>
    </div>
  );
}
