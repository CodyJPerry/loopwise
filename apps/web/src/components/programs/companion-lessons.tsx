"use client";

import { startTransition, useActionState, useOptimistic } from "react";
import Link from "next/link";
import { Check, ExternalLink, Lock, Plus } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { StatusPill } from "@/components/coach/status-pill";
import { Button, buttonVariants } from "@/components/ui/button";
import { IDLE, type ActionState } from "@/lib/action-state";
import { courseStateLabel } from "@/lib/program-view";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { cn } from "@/lib/utils";
import { siteLabel } from "@/components/programs/site-label";
import { setLessonWatchedAction, setSectionWatchedAction } from "@/server/actions/companion";
import { startCourseAction } from "@/server/actions/programs";
import type { CourseView, LessonView } from "@/server/services/programs";

type WatchUpdate = { ids: string[]; watched: boolean };

/** "12 min", or null when the outline gives no timings. */
const minutesLabel = (minutes: number | null) => (minutes === null ? null : `${minutes} min`);

/** One dispatcher for both toggles, so marks are sent in order. */
async function watchAction(prev: ActionState, formData: FormData): Promise<ActionState> {
  return formData.has("courseId")
    ? setSectionWatchedAction(prev, formData)
    : setLessonWatchedAction(prev, formData);
}

function LessonRow({
  lesson,
  watched,
  site,
  onToggle,
}: {
  lesson: LessonView;
  watched: boolean;
  site: string;
  onToggle: (lesson: LessonView, watched: boolean) => void;
}) {
  const checkboxId = `lesson-${lesson.id}-watched`;
  const minutes = minutesLabel(lesson.minutes);
  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 gap-y-2 py-3.5 first:pt-1 last:pb-1 sm:grid-cols-[2rem_minmax(0,1fr)_auto] sm:items-start">
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-7 items-center justify-center rounded-full text-xs font-bold tabular-nums transition-colors",
          watched ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
        )}
      >
        {watched ? <Check className="size-3.5" /> : lesson.position}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-baseline gap-x-2 leading-snug">
          <span className="sr-only">Lesson {lesson.position}: </span>
          <span className={cn("font-semibold", watched && "text-muted-foreground")}>
            {lesson.title}
          </span>
          {minutes ? (
            <span className="font-mono text-xs text-ink-muted tabular-nums">{minutes}</span>
          ) : null}
        </p>
        {lesson.description ? (
          <p className="line-clamp-2 text-sm text-muted-foreground">{lesson.description}</p>
        ) : null}
      </div>
      <div className="col-start-2 flex flex-wrap items-center gap-1 sm:col-start-3 sm:justify-end">
        <a
          href={lesson.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-primary hover:bg-teal-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Watch
          <ExternalLink aria-hidden className="size-3.5" />
          <span className="sr-only">
            {" "}
            {lesson.title} on {siteLabel(site)} (opens in a new tab)
          </span>
        </a>
        <label
          htmlFor={checkboxId}
          className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-3 text-sm font-semibold transition-colors hover:bg-muted has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
        >
          <input
            id={checkboxId}
            type="checkbox"
            checked={watched}
            onChange={(event) => onToggle(lesson, event.target.checked)}
            className="size-5 cursor-pointer accent-primary"
          />
          Watched
          <span className="sr-only">: {lesson.title}</span>
        </label>
      </div>
    </li>
  );
}

/** Start a companion section at once: its outline is the source, so no pick is needed. */
function StartSection({
  course,
  onAddSources,
}: {
  course: CourseView;
  onAddSources: (opener: HTMLButtonElement) => void;
}) {
  const [state, action, pending] = useActionState(startCourseAction, IDLE);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <form onSubmit={submitKeepingValues(action)}>
          <input type="hidden" name="courseId" value={course.id} />
          <Button type="submit" disabled={pending}>
            {pending ? "Starting..." : `Start Section ${course.position}`}
          </Button>
        </form>
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={(e) => onAddSources(e.currentTarget)}
        >
          <Plus aria-hidden />
          Add library sources too
        </Button>
      </div>
      {state.status === "error" ? <FormMessage state={state} /> : null}
    </div>
  );
}

/**
 * A companion section: its lessons with Watch links and Watched toggles, Mark section watched,
 * and the gate. Lessons stay usable while the section is locked, because watching them is what
 * unlocks it. Marks are optimistic; the server's revalidation brings the new lock reason.
 */
export function CompanionSection({
  course,
  site,
  headingId,
  onAddSources,
}: {
  course: CourseView;
  site: string;
  headingId: string;
  onAddSources: (course: CourseView, opener: HTMLButtonElement) => void;
}) {
  const lessons = course.lessons ?? [];
  const serverWatched = new Set(lessons.filter((l) => l.watchedAt !== null).map((l) => l.id));
  const [watched, applyWatch] = useOptimistic(
    serverWatched,
    (current: Set<string>, update: WatchUpdate) => {
      const next = new Set(current);
      for (const id of update.ids) {
        if (update.watched) next.add(id);
        else next.delete(id);
      }
      return next;
    },
  );
  const [state, dispatch, pending] = useActionState(watchAction, IDLE);

  const done = lessons.filter((l) => watched.has(l.id)).length;
  const allWatched = lessons.length > 0 && done === lessons.length;
  const locked = course.state === "locked";
  const started = course.state === "in-progress" || course.state === "completed";
  const totalMinutes = lessons.reduce((sum, l) => sum + (l.minutes ?? 0), 0);

  function send(update: WatchUpdate, fields: Record<string, string>) {
    const formData = new FormData();
    for (const [key, value] of Object.entries(fields)) formData.set(key, value);
    startTransition(() => {
      applyWatch(update);
      dispatch(formData);
    });
  }

  const toggleLesson = (lesson: LessonView, value: boolean) =>
    send({ ids: [lesson.id], watched: value }, { lessonId: lesson.id, watched: String(value) });
  const toggleSection = () =>
    send(
      { ids: lessons.map((l) => l.id), watched: !allWatched },
      { courseId: course.id, watched: String(!allWatched) },
    );

  return (
    <div
      className={cn(
        "rounded-xl border bg-card px-4 py-4 shadow-[0_1px_2px_rgb(23_32_30/0.04)] sm:px-5",
        locked
          ? "border-[1.5px] border-dashed border-locked shadow-none"
          : course.state === "completed"
            ? "border-border"
            : "border-primary/35",
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
        <div className="min-w-0 flex-1">
          <p className="text-[0.8125rem] font-bold text-primary">Section {course.position}</p>
          <h3
            id={headingId}
            className="text-[1.0625rem] leading-snug font-bold tracking-[-0.01em] text-balance"
          >
            {course.title}
            {locked ? <span className="sr-only">, locked</span> : null}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground tabular-nums">
            {done} of {lessons.length} watched
            {totalMinutes > 0 ? <span aria-hidden> · </span> : null}
            {totalMinutes > 0 ? `${totalMinutes} min` : null}
          </p>
        </div>
        <StatusPill
          status={course.state === "completed" ? "mastered" : locked ? "locked" : "open"}
          label={locked ? "Locked" : courseStateLabel(course)}
          className="self-start"
        />
      </div>

      {locked && course.reasons.length > 0 ? (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2.5 text-sm text-muted-foreground">
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{course.reasons.join(" ")}</span>
        </p>
      ) : null}

      <details open={!started} className="group mt-3">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-full text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <span className="group-open:hidden">Show {lessons.length} lessons</span>
          <span className="hidden group-open:inline">Lessons</span>
        </summary>
        <ol className="divide-y divide-border" aria-label={`Lessons in section ${course.position}`}>
          {lessons.map((lesson) => (
            <LessonRow
              key={lesson.id}
              lesson={lesson}
              watched={watched.has(lesson.id)}
              site={site}
              onToggle={toggleLesson}
            />
          ))}
        </ol>
      </details>

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
        {course.state === "ready" ? (
          <StartSection course={course} onAddSources={(opener) => onAddSources(course, opener)} />
        ) : null}
        {started && course.topicId ? (
          <Link
            href={`/topics/${course.topicId}`}
            className={buttonVariants({
              variant: course.state === "completed" ? "outline" : "default",
            })}
          >
            {course.state === "completed" ? "Open topic" : "Continue"}
            <span className="sr-only"> for section {course.position}</span>
          </Link>
        ) : null}
        {lessons.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            onClick={toggleSection}
            aria-pressed={allWatched}
            className="sm:ml-auto"
          >
            {allWatched ? "Mark section unwatched" : "Mark section watched"}
          </Button>
        ) : null}
        {pending ? (
          <span role="status" className="sr-only">
            Saving
          </span>
        ) : null}
        {state.status === "error" ? <FormMessage state={state} className="basis-full" /> : null}
      </div>
    </div>
  );
}
