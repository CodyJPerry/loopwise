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
};

const CONFIRM_WINDOW_MS = 4000;

/** Two-step delete: the first press arms the button, the second within a few seconds deletes. */
function DeleteTopic({ topicId }: { topicId: string }) {
  const [armed, setArmed] = useState(false);
  const [state, setState] = useState<ActionState>(IDLE);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), CONFIRM_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [armed]);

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

  return (
    <span className="inline-flex items-center gap-2">
      <Button
        type="button"
        variant={armed ? "destructive" : "ghost"}
        size="sm"
        onClick={handleClick}
        disabled={pending}
        aria-live="polite"
      >
        {pending ? "Deleting..." : armed ? "Press again to delete everything" : "Delete"}
      </Button>
      {state.status === "error" ? <FormMessage state={state} /> : null}
    </span>
  );
}

export function TopicHeader({ topic }: TopicHeaderProps) {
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
    <header className="reveal">
      <p className="mb-3 font-mono text-xs tracking-wide text-margin uppercase">
        {DEPTH_COPY[topic.depth].label}
        <span className="text-muted-foreground normal-case">
          {" "}
          · {DEPTH_COPY[topic.depth].blurb}
        </span>
      </p>
      <h1 className="font-display text-4xl leading-[1.08] tracking-[-0.025em] text-balance sm:text-5xl">
        {topic.title}
      </h1>
      {topic.goal ? (
        <p className="mt-4 max-w-prose border-l-2 border-margin/50 pl-4 text-lg text-muted-foreground italic">
          {topic.goal}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap items-center gap-1">
        <Button ref={editButtonRef} type="button" variant="ghost" size="sm" onClick={startEditing}>
          Edit <span className="kbd ml-1">E</span>
        </Button>
        <DeleteTopic topicId={topic.id} />
      </div>
    </header>
  );
}
