import Link from "next/link";
import { Check, Clock } from "lucide-react";
import { Meter } from "@/components/coach/meter";
import { InlineMarkdown } from "@/components/lesson/lesson-body";
import { LessonsRequest } from "@/components/lesson/lessons-request";
import { Section, SectionError } from "@/components/page-section";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { LessonsState } from "@/server/services/lessons";

export const lessonHref = (topicId: string, moduleId: string, position: number) =>
  `/topics/${topicId}/modules/${moduleId}/lessons/${position}`;

/**
 * The module page's first section: the lessons to read before any testing, in order, with read
 * checks, minutes and a meter. Before the lessons exist it queues them (on first view) or shows the
 * writing and failed states.
 */
export function LessonsSection({
  state,
  topicId,
  moduleId,
}: {
  /** null when the lessons could not be read. */
  state: LessonsState | null;
  topicId: string;
  moduleId: string;
}) {
  if (state === null) {
    return (
      <Section number={0} anchor="lessons" title="Lessons">
        <SectionError what="lessons" />
      </Section>
    );
  }

  if (state.status !== "ready") {
    return (
      <Section number={0} anchor="lessons" title="Lessons">
        <LessonsRequest moduleId={moduleId} status={state.status} error={state.error} />
      </Section>
    );
  }

  const { lessons, gate } = state;
  const readCount = lessons.filter((l) => l.read).length;
  const total = lessons.length;
  const nextUnread = lessons.find((l) => !l.read) ?? null;
  const minutesLeft = lessons.filter((l) => !l.read).reduce((sum, l) => sum + l.minutes, 0);

  return (
    <Section
      number={0}
      anchor="lessons"
      title="Lessons"
      aside={
        <span className="tabular-nums">
          {readCount} of {total} read
        </span>
      }
    >
      <div className="space-y-5">
        <div className="space-y-2">
          <Meter
            value={total === 0 ? 0 : readCount / total}
            label="Lessons read"
            valueText={`${readCount} of ${total} lessons read`}
          />
          <p className="text-sm text-muted-foreground">
            {nextUnread ? (
              `Read these in order before the quiz. About ${minutesLeft} min left.`
            ) : gate.open ? (
              <>
                All lessons read.{" "}
                <Link
                  href={`/topics/${topicId}/modules/${moduleId}#section-2`}
                  className="font-semibold text-primary hover:underline"
                >
                  Start the quiz
                </Link>
                .
              </>
            ) : (
              (gate.reasons[0] ?? "")
            )}
          </p>
        </div>

        <ol className="space-y-2">
          {lessons.map((lesson) => {
            const next = lesson.id === nextUnread?.id;
            return (
              <li key={lesson.id}>
                <Link
                  href={lessonHref(topicId, moduleId, lesson.position)}
                  className={cn(
                    "group flex items-center gap-3.5 rounded-xl border px-3.5 py-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:gap-4 sm:px-4",
                    next
                      ? "border-primary/40 bg-teal-soft/50 hover:bg-teal-soft"
                      : "border-border bg-card hover:border-primary/35",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold tabular-nums",
                      lesson.read
                        ? "bg-primary text-primary-foreground"
                        : next
                          ? "bg-card text-primary ring-2 ring-primary"
                          : "bg-muted text-ink-muted",
                    )}
                  >
                    {lesson.read ? <Check className="size-4" /> : lesson.position}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block leading-snug font-semibold text-balance group-hover:text-primary">
                      <span className="sr-only">Lesson {lesson.position}: </span>
                      <InlineMarkdown text={lesson.title} links={false} />
                    </span>
                    {lesson.conceptNames.length > 0 ? (
                      <span className="mt-0.5 block truncate text-xs text-ink-muted">
                        {lesson.conceptNames.join(", ")}
                      </span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs sm:flex-row sm:items-center sm:gap-3">
                    <span className="inline-flex items-center gap-1 text-ink-muted tabular-nums">
                      <Clock aria-hidden className="size-3.5" />
                      {lesson.minutes} min
                    </span>
                    <span
                      className={cn(
                        "font-semibold",
                        lesson.read ? "text-primary" : next ? "text-teal-ink" : "text-ink-muted",
                      )}
                    >
                      {lesson.read ? "Read" : next ? "Read next" : "Not read"}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>

        {nextUnread ? (
          <Link
            href={lessonHref(topicId, moduleId, nextUnread.position)}
            className={buttonVariants()}
          >
            {readCount === 0
              ? "Start with lesson 1"
              : `Continue with lesson ${nextUnread.position}`}
          </Link>
        ) : null}
      </div>
    </Section>
  );
}
