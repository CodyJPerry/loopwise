"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { startAssessmentAction } from "@/server/actions/assessments";

/** Starting writes fresh questions; the action redirects to the assessment page on success. */
export function StartAssessment({
  topicId,
  moduleId,
  retake,
}: {
  topicId: string;
  moduleId: string;
  retake: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-2">
      <Button
        type="button"
        size="lg"
        className="px-4"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await startAssessmentAction(topicId, moduleId);
            if (result?.status === "error") setError(result.message);
          })
        }
      >
        {pending
          ? "Writing your questions..."
          : retake
            ? "Start the retake"
            : "Start the assessment"}
      </Button>
      {error ? (
        <p role="alert" className="text-destructive italic">
          {error}
        </p>
      ) : null}
    </div>
  );
}
