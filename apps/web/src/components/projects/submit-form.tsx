"use client";

import { useActionState, useId, useState } from "react";
import { GitBranch, ShieldCheck } from "lucide-react";
import { FieldError, FormMessage } from "@/components/form-message";
import { FIELD, LABEL, TEXTAREA } from "@/components/programs/program-fields";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { parseGithubRepoUrl } from "@/lib/project-verdict";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { cn } from "@/lib/utils";
import { submitProjectAction } from "@/server/actions/projects";

export const SUBMIT_NOTE_MAX = 500;

export const PRIVACY_LINE =
  "Loopwise copies this repo with your GitHub login and sends its source files to Claude for review. Secrets files are never sent.";

/**
 * Submit solution, or Improve solution after a review: a github.com repo (public or private), an
 * optional branch, an optional live URL (linked, never fetched) and a note on what to look at.
 * The press fetches the repo and starts one Claude review.
 */
export function SubmitForm({
  courseId,
  improving,
  defaults,
}: {
  courseId: string;
  /** True once a submission exists: the press reads "Submit improved solution". */
  improving: boolean;
  defaults?: { repoUrl: string; branch: string | null; liveUrl: string | null };
}) {
  const id = useId();
  const [state, action, pending] = useActionState(submitProjectAction, IDLE);
  const [repo, setRepo] = useState(defaults?.repoUrl ?? "");
  const [noteLength, setNoteLength] = useState(0);
  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};
  const parsed = repo.trim() === "" ? null : parseGithubRepoUrl(repo.trim());
  const repoHint =
    repo.trim() === ""
      ? "A github.com repository address. Private repos work through your GitHub login."
      : parsed
        ? `Reviews ${parsed.owner}/${parsed.repo}${parsed.ref ? ` on ${parsed.ref}` : ""}.`
        : "Use an address like https://github.com/you/your-repo.";

  return (
    <form onSubmit={submitKeepingValues(action)} className="space-y-4">
      <input type="hidden" name="courseId" value={courseId} />
      <div>
        <label htmlFor={`${id}-repo`} className={LABEL}>
          GitHub repository
        </label>
        <input
          id={`${id}-repo`}
          name="repoUrl"
          type="url"
          required
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          defaultValue={defaults?.repoUrl}
          onChange={(e) => setRepo(e.currentTarget.value)}
          placeholder="https://github.com/you/your-repo"
          aria-invalid={errors.repoUrl ? true : undefined}
          aria-describedby={`${id}-repo-hint${errors.repoUrl ? ` ${id}-repo-error` : ""}`}
          className={cn(FIELD, "font-mono text-sm")}
        />
        <FieldError id={`${id}-repo-error`} message={errors.repoUrl} />
        <p
          id={`${id}-repo-hint`}
          className={cn(
            "mt-1.5 text-xs",
            repo.trim() !== "" && !parsed ? "text-status-action" : "text-ink-muted",
          )}
        >
          {repoHint}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-branch`} className={LABEL}>
            <GitBranch aria-hidden className="mr-1 inline size-3.5" />
            Branch <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <input
            id={`${id}-branch`}
            name="branch"
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            defaultValue={defaults?.branch ?? ""}
            placeholder="main"
            aria-invalid={errors.branch ? true : undefined}
            aria-describedby={errors.branch ? `${id}-branch-error` : undefined}
            className={cn(FIELD, "font-mono text-sm")}
          />
          <FieldError id={`${id}-branch-error`} message={errors.branch} />
        </div>
        <div>
          <label htmlFor={`${id}-live`} className={LABEL}>
            Live site <span className="font-normal text-muted-foreground">(optional)</span>
          </label>
          <input
            id={`${id}-live`}
            name="liveUrl"
            type="url"
            inputMode="url"
            autoComplete="off"
            defaultValue={defaults?.liveUrl ?? ""}
            placeholder="https://"
            aria-invalid={errors.liveUrl ? true : undefined}
            aria-describedby={`${id}-live-hint${errors.liveUrl ? ` ${id}-live-error` : ""}`}
            className={cn(FIELD, "font-mono text-sm")}
          />
          <FieldError id={`${id}-live-error`} message={errors.liveUrl} />
          <p id={`${id}-live-hint`} className="mt-1.5 text-xs text-ink-muted">
            Linked on the review, not checked.
          </p>
        </div>
      </div>

      <div>
        <label htmlFor={`${id}-note`} className={LABEL}>
          What do you want feedback on?{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <textarea
          id={`${id}-note`}
          name="note"
          rows={3}
          maxLength={SUBMIT_NOTE_MAX}
          onChange={(e) => setNoteLength(e.currentTarget.value.length)}
          placeholder="I am not sure my error handling is right."
          aria-invalid={errors.note ? true : undefined}
          aria-describedby={`${id}-note-count${errors.note ? ` ${id}-note-error` : ""}`}
          className={TEXTAREA}
        />
        <FieldError id={`${id}-note-error`} message={errors.note} />
        <p id={`${id}-note-count`} className="mt-1 text-right font-mono text-xs text-ink-muted">
          {noteLength} / {SUBMIT_NOTE_MAX}
        </p>
      </div>

      <p className="flex gap-2 rounded-lg bg-muted/60 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        {PRIVACY_LINE}
      </p>

      <Button type="submit" size="lg" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Sending..." : improving ? "Submit improved solution" : "Submit for review"}
      </Button>
      {state.status === "error" && !Object.keys(errors).length ? (
        <FormMessage state={state} />
      ) : null}
    </form>
  );
}
