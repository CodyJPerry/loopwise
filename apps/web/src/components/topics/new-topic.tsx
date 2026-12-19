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
    <section aria-labelledby="new-topic-heading" className="relative">
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 id="new-topic-heading" className="font-display text-xl italic">
          Begin a topic
        </h2>
        <span className="hidden text-sm text-muted-foreground sm:inline">
          Press <span className="kbd">N</span> to start writing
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
