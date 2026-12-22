import { ExternalLink, Gauge, GitCommitHorizontal, Lock } from "lucide-react";
import { LessonBody } from "@/components/lesson/lesson-body";
import { renderLessonMarkdown } from "@/components/lesson/render";
import { formatDate, plural } from "@/lib/format";
import type { StoryView, SubmissionView } from "@/lib/project-view";
import { STORY_STATUS_LABEL } from "@/lib/project-verdict";
import { cn } from "@/lib/utils";
import { STORY_TONE, verdictText } from "./project-labels";

const LINK =
  "inline-flex items-start gap-1 font-semibold text-primary underline-offset-4 hover:underline";

function NewTab() {
  return (
    <>
      <ExternalLink aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="sr-only">(opens in a new tab)</span>
    </>
  );
}

/**
 * What a ready review did to concept mastery, or null when it did nothing worth saying (an older
 * review, or one with no tagged stories). Evidence never unlocks a module or changes the verdict.
 */
export function evidenceText(evidence: SubmissionView["evidence"]): string | null {
  if (evidence.skipped === "same_commit") {
    return "Same commit as an earlier review, so mastery was not updated again";
  }
  if (evidence.applied && evidence.concepts > 0) {
    return `Updated mastery for ${plural(evidence.concepts, "concept")}`;
  }
  return null;
}

export function VerdictPill({ submission }: { submission: SubmissionView }) {
  if (!submission.verdict) return null;
  const met = submission.verdict === "met";
  return (
    <span
      className={cn(
        "inline-flex min-h-8 items-center rounded-full px-3.5 text-sm font-extrabold",
        met ? "bg-primary text-primary-foreground" : "bg-status-action/15 text-foreground",
      )}
    >
      {verdictText(submission.verdict, submission.requiredMet ?? 0, submission.requiredTotal ?? 0)}
    </span>
  );
}

/** Repo, branch, commit, privacy and the live link: what this review looked at. */
export function SubmissionMeta({ submission }: { submission: SubmissionView }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-ink-muted">
      <a href={submission.repoUrl} target="_blank" rel="noreferrer" className={LINK}>
        {submission.repoOwner}/{submission.repoName}
        <NewTab />
      </a>
      <span>{submission.ref ?? "default branch"}</span>
      {submission.commitSha ? (
        <span className="inline-flex items-center gap-1">
          <GitCommitHorizontal aria-hidden className="size-3.5" />
          {submission.commitSha.slice(0, 7)}
        </span>
      ) : null}
      {submission.isPrivate ? (
        <span className="inline-flex items-center gap-1">
          <Lock aria-hidden className="size-3" />
          private
        </span>
      ) : null}
      <span>{formatDate(submission.createdAt)}</span>
    </p>
  );
}

function SentDisclosure({ submission }: { submission: SubmissionView }) {
  const m = submission.manifest;
  if (!m) return null;
  const kb = Math.max(1, Math.round(m.sentBytes / 1024));
  return (
    <details className="group rounded-lg border border-border">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-semibold">
        What was sent: {plural(m.sentCount, "file")}, {kb} KB
        {m.redactions > 0 ? `, ${plural(m.redactions, "value")} redacted` : ""}
      </summary>
      <div className="space-y-3 border-t border-border px-4 py-3 text-sm">
        {m.skipped.length > 0 ? (
          <p className="text-muted-foreground">
            Left out:{" "}
            {m.skipped.map((s, i) => (
              <span key={s.reason}>
                {i > 0 ? ", " : ""}
                {s.count} {s.reason}
              </span>
            ))}
            .
          </p>
        ) : null}
        {m.redactions > 0 ? (
          <p className="text-muted-foreground">
            Secret-looking values were replaced with [redacted] before sending.
          </p>
        ) : null}
        <ul className="max-h-56 space-y-0.5 overflow-y-auto font-mono text-xs text-muted-foreground">
          {m.files.map((f) => (
            <li key={f.path} className="flex justify-between gap-4">
              <span className="break-all">{f.path}</span>
              <span className="shrink-0 tabular-nums">{f.bytes} B</span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

/**
 * A ready review: the verdict (computed in code), the mentor summary, each story with its status,
 * feedback and evidence links at the reviewed commit, strengths, improvements with suggested code,
 * next steps, and exactly what was sent.
 */
export function ProjectReview({
  submission,
  stories,
}: {
  submission: SubmissionView;
  stories: StoryView[];
}) {
  const review = submission.review;
  if (!review) return null;
  const storyText = new Map(stories.map((s) => [s.id, s]));
  const evidence = evidenceText(submission.evidence);
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <VerdictPill submission={submission} />
        <SubmissionMeta submission={submission} />
        {submission.liveUrl ? (
          <p className="text-xs text-muted-foreground">
            <a href={submission.liveUrl} target="_blank" rel="noreferrer" className={LINK}>
              Live site
              <NewTab />
            </a>{" "}
            (not checked: the review reads code only)
          </p>
        ) : null}
      </div>

      {evidence ? (
        <p className="flex items-center gap-2 text-sm font-semibold text-teal-ink">
          <Gauge aria-hidden className="size-4 shrink-0" />
          {evidence}
        </p>
      ) : null}

      <p className="text-[1.0625rem] leading-relaxed">{review.summary}</p>

      <div>
        <h3 className="mb-2 text-[0.9375rem] font-bold">Story by story</h3>
        <ol className="space-y-3">
          {review.stories.map((result) => {
            const story = storyText.get(result.storyId);
            return (
              <li key={result.storyId} className="rounded-lg border border-border p-3.5 sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 font-semibold">
                    {story?.text ?? result.storyId}
                    {story && !story.required ? (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">Bonus</span>
                    ) : null}
                  </p>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold",
                      STORY_TONE[result.status],
                    )}
                  >
                    {STORY_STATUS_LABEL[result.status]}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-muted-foreground">{result.feedback}</p>
                {result.evidence.length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {result.evidence.map((e) => (
                      <li key={`${e.path}:${e.lineStart}`} className="text-sm">
                        <a
                          href={e.url}
                          target="_blank"
                          rel="noreferrer"
                          className={cn(LINK, "font-mono text-xs")}
                        >
                          {e.path}:{e.lineStart}
                          {e.lineEnd !== e.lineStart ? `-${e.lineEnd}` : ""}
                          <NewTab />
                        </a>
                        {e.note ? (
                          <span className="ml-2 text-muted-foreground">{e.note}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>

      {review.strengths.length > 0 ? (
        <div>
          <h3 className="mb-2 text-[0.9375rem] font-bold">What works well</h3>
          <ul className="space-y-1.5">
            {review.strengths.map((s) => (
              <li key={s} className="flex gap-2 text-sm">
                <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
                {s}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {review.improvements.length > 0 ? (
        <div>
          <h3 className="mb-2 text-[0.9375rem] font-bold">Improve it</h3>
          <ol className="space-y-4">
            {review.improvements.map((imp, i) => (
              <li key={`${imp.title}-${i}`} className="space-y-2">
                <p className="font-semibold">{imp.title}</p>
                <p className="text-sm text-muted-foreground">{imp.why}</p>
                {imp.url && imp.path ? (
                  <a
                    href={imp.url}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(LINK, "font-mono text-xs")}
                  >
                    {imp.path}
                    {imp.line ? `:${imp.line}` : ""}
                    <NewTab />
                  </a>
                ) : null}
                {imp.suggestionMarkdown ? (
                  <LessonBody
                    value={renderLessonMarkdown(imp.suggestionMarkdown)}
                    className="text-sm"
                  />
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {review.nextSteps.length > 0 ? (
        <div>
          <h3 className="mb-2 text-[0.9375rem] font-bold">Next steps</h3>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {review.nextSteps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
      ) : null}

      <SentDisclosure submission={submission} />
    </div>
  );
}
