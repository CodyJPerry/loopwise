import { Check } from "lucide-react";
import type { StoryResultView, StoryView } from "@/lib/project-view";
import { STORY_STATUS_LABEL } from "@/lib/project-verdict";
import { cn } from "@/lib/utils";
import { STORY_TONE } from "./project-labels";

function StoryItem({ story, result }: { story: StoryView; result?: StoryResultView }) {
  return (
    <li className="flex gap-3 py-2.5">
      <span
        aria-hidden
        className={cn(
          "mt-0.5 grid size-5 shrink-0 place-items-center rounded border-[1.5px]",
          result?.status === "met"
            ? "border-primary bg-primary text-primary-foreground"
            : "border-primary/50",
        )}
      >
        {result?.status === "met" ? <Check className="size-3.5" /> : null}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-[0.9375rem] font-semibold">{story.text}</span>
          {result ? (
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-bold",
                STORY_TONE[result.status],
              )}
            >
              {STORY_STATUS_LABEL[result.status]}
            </span>
          ) : null}
        </div>
        {story.concepts.length > 0 ? (
          <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-ink-muted">Exercises</span>
            {story.concepts.map((concept, index) => (
              <span
                key={`${concept.name}-${index}`}
                className="rounded-full bg-teal-soft px-2 py-0.5 text-xs font-semibold text-teal-ink"
              >
                {concept.name}
              </span>
            ))}
          </p>
        ) : null}
        {story.checks.length > 0 ? (
          <ul className="mt-1 space-y-0.5 text-sm text-muted-foreground">
            {story.checks.map((check) => (
              <li key={check} className="flex gap-2">
                <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-ink-muted" />
                {check}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

/**
 * "Your users should be able to:" then "Bonus:", the Frontend Mentor way. Each story's checks
 * are the grading key; after a review each story carries its status.
 */
export function ProjectStories({
  stories,
  results,
}: {
  stories: StoryView[];
  results?: StoryResultView[];
}) {
  const byId = new Map((results ?? []).map((r) => [r.storyId, r]));
  const required = stories.filter((s) => s.required);
  const bonus = stories.filter((s) => !s.required);
  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-[0.9375rem] font-bold">Your users should be able to:</h3>
        <ul className="divide-y divide-border">
          {required.map((s) => (
            <StoryItem key={s.id} story={s} result={byId.get(s.id)} />
          ))}
        </ul>
      </div>
      {bonus.length > 0 ? (
        <div>
          <h3 className="text-[0.9375rem] font-bold">
            Bonus:{" "}
            <span className="font-normal text-muted-foreground">
              optional, never needed to pass
            </span>
          </h3>
          <ul className="divide-y divide-border">
            {bonus.map((s) => (
              <StoryItem key={s.id} story={s} result={byId.get(s.id)} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
