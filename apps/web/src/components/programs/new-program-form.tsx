"use client";

import { useActionState, useId } from "react";
import Link from "next/link";
import { FormMessage } from "@/components/form-message";
import { CourseListEditor } from "@/components/programs/course-list-editor";
import { createProgramAction } from "@/server/actions/programs";
import { ProgramFields } from "@/components/programs/program-fields";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { submitKeepingValues } from "@/lib/submit-keeping-values";

/**
 * Create a program by hand: its fields, then the ordered course titles. Redirects on success.
 * `initialSubject` (from `?subject=`) prefills the subject, and the title follows it.
 */
export function ManualProgramForm({
  subjects,
  initialSubject = "",
}: {
  subjects: string[];
  initialSubject?: string;
}) {
  const id = useId();
  const [state, action, pending] = useActionState(createProgramAction, IDLE);
  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};

  return (
    <form
      onSubmit={submitKeepingValues(action)}
      className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-12"
    >
      <div className="space-y-5">
        <ProgramFields
          id={id}
          subjects={subjects}
          errors={errors}
          follow
          defaults={
            initialSubject
              ? { title: "", subject: initialSubject, depth: "working", goal: null }
              : undefined
          }
        />
      </div>

      <div className="space-y-6">
        <CourseListEditor initial={[]} error={errors.courses} />

        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? "Creating..." : "Create program"}
          </Button>
          <Link
            href="/learn?show=programs"
            className="px-2 text-sm font-semibold text-primary underline-offset-4 hover:underline"
          >
            Cancel
          </Link>
          {state.status === "idle" ? null : <FormMessage state={state} className="basis-full" />}
        </div>
      </div>
    </form>
  );
}
