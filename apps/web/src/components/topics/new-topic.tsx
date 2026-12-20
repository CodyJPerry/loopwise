"use client";

import { useCallback, useRef } from "react";
import { TopicForm } from "@/components/topics/topic-form";
import { createTopicAction } from "@/server/actions/topics";
import { useHotkey } from "@/lib/use-hotkey";

export function NewTopic({ autoFocus }: { autoFocus: boolean }) {
  const titleRef = useRef<HTMLInputElement>(null);
  const focusTitle = useCallback(() => titleRef.current?.focus(), []);
  useHotkey("n", focusTitle);

  return (
    <section
      id="add-topic"
      aria-labelledby="new-topic-heading"
      className="scroll-mt-24 rounded-2xl border border-border bg-card p-5 sm:p-7"
    >
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div>
          <h2 id="new-topic-heading" className="text-xl font-extrabold tracking-[-0.02em]">
            Add a topic
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Name it here, then add a link, an upload or pasted text on the topic page.
          </p>
        </div>
        <span className="hidden text-sm text-muted-foreground sm:inline">
          Press <span className="kbd">N</span> to start typing
        </span>
      </div>
      <TopicForm
        action={createTopicAction}
        submitLabel="Create topic"
        pendingLabel="Creating..."
        titleRef={(node) => {
          titleRef.current = node;
          if (node && autoFocus) node.focus();
        }}
      />
    </section>
  );
}
