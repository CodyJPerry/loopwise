"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/form-message";
import { TopicForm, type TopicCodeLanguage } from "@/components/topics/topic-form";
import { IDLE, type ActionState } from "@/lib/action-state";
import { DEPTH_COPY, type DepthKey } from "@/lib/depths";
import { useHotkey } from "@/lib/use-hotkey";
import { deleteTopicAction, updateTopicAction } from "@/server/actions/topics";

type TopicHeaderProps = {
  topic: {
    id: string;
    title: string;
    depth: DepthKey;
    goal: string | null;
    codeLanguage: TopicCodeLanguage["language"];
    codeLanguageSource: TopicCodeLanguage["source"];
  };
  /** One line under the title, such as "From MDN, Closures. 22 concepts in 7 modules." */
  summary?: string | null;
  /** Set when the topic is a course: the delete confirm says what happens to the course. */
  course?: { position: number; programTitle: string; completed: boolean } | null;
};

const CONFIRM_WINDOW_MS = 4000;
/** Long enough to read the course warning before the button disarms. */
const COURSE_CONFIRM_WINDOW_MS = 9000;

/** What deleting does to the course this topic belongs to. */
function courseWarning(course: NonNullable<TopicHeaderProps["course"]>): string {
  return `This topic is Course ${course.position} of ${course.programTitle}. ${
    course.completed
      ? "The course stays completed."
      : "The course goes back to Ready to start unless it is completed."
  }`;
}

/** Two-step delete: the first press arms the button, the second within a few seconds deletes. */
function DeleteTopic({
  topicId,
  course,
}: {
  topicId: string;
  course?: TopicHeaderProps["course"];
}) {
  const [armed, setArmed] = useState(false);
  const [state, setState] = useState<ActionState>(IDLE);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(
      () => setArmed(false),
      course ? COURSE_CONFIRM_WINDOW_MS : CONFIRM_WINDOW_MS,
    );
    return () => clearTimeout(timer);
  }, [armed, course]);

  function handleClick() {
    if (!armed) {
      setArmed(true);
      return;
    }
    startTransition(async () => {
      const result = await deleteTopicAction(topicId);
      setState(result);
      setArmed(false);
    });
  }

  const warning = course ? courseWarning(course) : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant={armed ? "destructive" : "ghost"}
        size="sm"
        onClick={handleClick}
        disabled={pending}
        aria-live="polite"
        aria-describedby={armed && warning ? `${topicId}-course-warning` : undefined}
      >
        {pending ? "Deleting..." : armed ? "Press again to delete everything" : "Delete"}
      </Button>
      {armed && warning ? (
        <span
          id={`${topicId}-course-warning`}
          role="status"
          className="basis-full rounded-[0.875rem] border border-status-action/30 bg-status-action/5 px-3 py-2 text-sm text-foreground sm:basis-auto"
        >
          {warning}
        </span>
      ) : null}
      {state.status === "error" ? <FormMessage state={state} /> : null}
    </span>
  );
}

export function TopicHeader({ topic, summary, course }: TopicHeaderProps) {
  const [editing, setEditing] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const startEditing = useCallback(() => setEditing(true), []);
  useHotkey("e", startEditing, !editing);

  const stopEditing = useCallback(() => {
    setEditing(false);
    requestAnimationFrame(() => editButtonRef.current?.focus());
  }, []);

  const saveAndClose = useCallback(
    async (prev: ActionState, formData: FormData) => {
      const result = await updateTopicAction(topic.id, prev, formData);
      if (result.status === "success") stopEditing();
      return result;
    },
    [topic.id, stopEditing],
  );

  if (editing) {
    return (
      <header className="reveal">
        <h1 className="sr-only">Edit {topic.title}</h1>
        <TopicForm
          action={saveAndClose}
          defaults={topic}
          submitLabel="Save changes"
          pendingLabel="Saving..."
          onCancel={stopEditing}
          titleRef={(node) => node?.focus()}
          codeLanguage={{ language: topic.codeLanguage, source: topic.codeLanguageSource }}
        />
      </header>
    );
  }

  return (
    <header className="reveal space-y-3">
      <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] text-balance sm:text-5xl">
        {topic.title}
      </h1>
      {topic.goal ? (
        <p className="max-w-prose text-base text-muted-foreground">{topic.goal}</p>
      ) : null}
      {summary ? <p className="text-base text-muted-foreground">{summary}</p> : null}
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
        <span
          title={DEPTH_COPY[topic.depth].blurb}
          className="mr-2 inline-flex h-6 items-center rounded-full bg-teal-soft px-2.5 text-xs font-semibold text-teal-ink"
        >
          {DEPTH_COPY[topic.depth].label}
          <span className="sr-only">: {DEPTH_COPY[topic.depth].blurb}</span>
        </span>
        <Button ref={editButtonRef} type="button" variant="ghost" size="sm" onClick={startEditing}>
          Edit <span className="kbd ml-1">E</span>
        </Button>
        <DeleteTopic topicId={topic.id} course={course} />
      </div>
    </header>
  );
}
