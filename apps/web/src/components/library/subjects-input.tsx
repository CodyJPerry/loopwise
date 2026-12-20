"use client";

import { useEffect, useRef, useState } from "react";
import { SubjectChips } from "@/components/library/subject-chips";
import { previewSubjects } from "@/lib/library-view";
import { MAX_SUBJECTS } from "@/lib/subjects";
import { cn } from "@/lib/utils";

/**
 * Comma-separated subjects with a live preview of the tags they become. The field submits the raw
 * text; the server normalizes it, so the preview is only a guide.
 */
export function SubjectsInput({
  id,
  defaultValue = "",
  error,
  className,
}: {
  id: string;
  defaultValue?: string;
  error?: string;
  className?: string;
}) {
  const [text, setText] = useState(defaultValue);
  const inputRef = useRef<HTMLInputElement>(null);
  // A controlled field ignores form.reset(); follow the form's reset event instead.
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const onReset = () => setText(defaultValue);
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [defaultValue]);
  const preview = previewSubjects(text, MAX_SUBJECTS);
  const tooMany = previewSubjects(text, MAX_SUBJECTS + 1).length > MAX_SUBJECTS;
  return (
    <div className={cn("space-y-2", className)}>
      <input
        ref={inputRef}
        id={id}
        name="subjects"
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoComplete="off"
        placeholder="javascript, web apis"
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
        aria-invalid={error ? true : undefined}
        className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none placeholder:text-ink-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive"
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        Separate with commas, up to {MAX_SUBJECTS}.
        {tooMany ? ` Only the first ${MAX_SUBJECTS} are kept.` : null}
      </p>
      <SubjectChips subjects={preview} />
    </div>
  );
}
