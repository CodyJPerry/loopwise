"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormMessage } from "@/components/form-message";
import { IDLE, type ActionState } from "@/lib/action-state";
import { generateModuleQuizAction } from "@/server/actions/generation";
import type { QuizStatus } from "@/server/services/generation";

type StartQuizProps = {
  topicId: string;
  moduleId: string;
  quizStatus: QuizStatus;
  itemCount: number;
};

/** Ready quizzes are a plain link. Otherwise the click queues the quiz, then opens its page. */
export function StartQuiz({ topicId, moduleId, quizStatus, itemCount }: StartQuizProps) {
  const router = useRouter();
  const [state, setState] = useState<ActionState>(IDLE);
  const [pending, startTransition] = useTransition();
  const href = `/topics/${topicId}/modules/${moduleId}/quiz`;

  if (quizStatus === "ready") {
    return (
      <Link href={href} className={buttonVariants({ size: "sm", className: "px-3" })}>
        Start quiz
        <span className="font-mono text-[0.65rem] opacity-70">{itemCount}</span>
      </Link>
    );
  }

  if (quizStatus === "generating") {
    return (
      <span className="inline-flex items-center gap-2 font-mono text-xs tracking-wide text-status-busy">
        <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-current" />
        Writing the quiz...
      </span>
    );
  }

  function queueAndOpen() {
    startTransition(async () => {
      const result = await generateModuleQuizAction(topicId, moduleId);
      setState(result);
      if (result.status === "success") router.push(href);
    });
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button
        type="button"
        size="sm"
        variant={quizStatus === "failed" ? "outline" : "default"}
        disabled={pending}
        onClick={queueAndOpen}
        className="px-3"
      >
        {pending ? "Preparing..." : quizStatus === "failed" ? "Try the quiz again" : "Start quiz"}
      </Button>
      {state.status === "error" ? <FormMessage state={state} /> : null}
    </span>
  );
}
