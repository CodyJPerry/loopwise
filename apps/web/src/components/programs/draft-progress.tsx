"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, RotateCcw } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import type { DraftIntake, DraftStatus } from "@/lib/program-draft";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { cn } from "@/lib/utils";
import { discardDraftAction, retryDraftAction } from "@/server/actions/program-drafts";

/** The review page re-reads the draft this often while a draft or a redraft is running. */
export const DRAFT_POLL_MS = 5000;

/** Re-renders the server page every 5 s while `active`; pauses while the tab is hidden. */
export function DraftAutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, DRAFT_POLL_MS);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}

/** "2 min 05 s" since `since`, ticking every second. Empty on the server render. */
export function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0); // the server render has no clock, so start after mount
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  if (now === null) return <span className="tabular-nums">&nbsp;</span>;
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return (
    <span className="tabular-nums">{minutes > 0 ? `${minutes} min ${rest} s` : `${rest} s`}</span>
  );
}

type Stage = { key: "queued" | "researching" | "drafting"; label: string };

/** The stages a draft goes through, in order; research only when it was asked for. */
export function draftStages(researchEnabled: boolean): Stage[] {
  return [
    { key: "queued", label: "Waiting for the worker" },
    ...(researchEnabled
      ? [{ key: "researching" as const, label: "Researching current curricula" }]
      : []),
    { key: "drafting", label: "Drafting your program" },
  ];
}

const PURPOSE_WORD = {
  job: "For a job",
  project: "For a project",
  curiosity: "Curiosity",
  other: "Other",
};

function IntakeRecap({ intake, research }: { intake: DraftIntake; research: boolean }) {
  const rows: [string, string][] = [];
  if (intake.knows) rows.push(["You know", intake.knows]);
  if (intake.purpose) {
    const note = intake.purposeNote ? `: ${intake.purposeNote}` : "";
    rows.push(["Why", `${PURPOSE_WORD[intake.purpose]}${note}`]);
  } else if (intake.purposeNote) rows.push(["Why", intake.purposeNote]);
  if (intake.hoursPerWeek) rows.push(["Pace", `${intake.hoursPerWeek} h a week`]);
  rows.push(["Research", research ? "Yes, current curricula first" : "No, library only"]);
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[7rem_1fr]">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="font-mono text-xs leading-5 text-ink-muted">{term}</dt>
          <dd className="text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Queued, researching or drafting: where it is, how long it has run, and what was asked. */
export function DraftRunning({
  status,
  stageLabel,
  createdAt,
  researchEnabled,
  intake,
}: {
  status: DraftStatus;
  stageLabel: string | null;
  createdAt: string;
  researchEnabled: boolean;
  intake: DraftIntake;
}) {
  const stages = draftStages(researchEnabled);
  const current = Math.max(
    0,
    stages.findIndex((s) => s.key === status),
  );
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-12">
      <section
        aria-labelledby="draft-progress-heading"
        className="rounded-2xl border border-border bg-card p-5 sm:p-7"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="draft-progress-heading" className="text-xl font-extrabold tracking-[-0.02em]">
            {stageLabel ?? stages[current]?.label}
          </h2>
          <p className="font-mono text-sm text-teal-ink">
            <Elapsed since={createdAt} />
          </p>
        </div>
        <ol className="mt-6 space-y-0" role="list">
          {stages.map((stage, i) => {
            const done = i < current;
            const now = i === current;
            return (
              <li key={stage.key} className="relative flex gap-4 pb-6 last:pb-0">
                {i < stages.length - 1 ? (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-8 bottom-0 left-[0.9375rem] w-0.5",
                      done ? "bg-primary" : "bg-border",
                    )}
                  />
                ) : null}
                <span
                  aria-hidden
                  className={cn(
                    "relative grid size-8 shrink-0 place-items-center rounded-full border-2 text-xs font-bold",
                    done && "border-primary bg-primary text-primary-foreground",
                    now && "border-primary bg-teal-soft text-teal-ink",
                    !done && !now && "border-border bg-card text-ink-muted",
                  )}
                >
                  {done ? (
                    <Check className="size-4" />
                  ) : now ? (
                    <span className="size-2.5 animate-pulse rounded-full bg-primary" />
                  ) : (
                    i + 1
                  )}
                </span>
                <span className="pt-1">
                  <span
                    className={cn(
                      "block text-sm font-semibold",
                      !done && !now && "text-muted-foreground",
                    )}
                  >
                    {stage.label}
                  </span>
                  <span className="sr-only">
                    {done ? "(done)" : now ? "(in progress)" : "(next)"}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
        <p role="status" className="mt-7 border-t border-border pt-5 text-sm text-muted-foreground">
          This usually takes a few minutes. You can leave this page: the draft waits on Learn, and
          nothing becomes a program until you review it and press Create program.
        </p>
      </section>
      <aside className="space-y-3">
        <h2 className="text-sm font-bold">What you asked for</h2>
        <IntakeRecap intake={intake} research={researchEnabled} />
      </aside>
    </div>
  );
}

/** A draft that failed: the reason, Try again, and the ways out. */
export function DraftFailed({
  draftId,
  error,
  manualHref,
}: {
  draftId: string;
  error: string | null;
  manualHref: string;
}) {
  const [retryState, retry, retrying] = useActionState(retryDraftAction, IDLE);
  const [discardState, discard, discarding] = useActionState(discardDraftAction, IDLE);
  const state = retryState.status !== "idle" ? retryState : discardState;
  return (
    <section
      role="alert"
      aria-labelledby="draft-failed-heading"
      className="max-w-[44rem] rounded-2xl border-[1.5px] border-status-action/50 bg-card p-5 sm:p-7"
    >
      <h2 id="draft-failed-heading" className="text-xl font-extrabold tracking-[-0.02em]">
        The draft did not finish
      </h2>
      <p className="mt-2 text-[0.9375rem] text-muted-foreground">
        {error ?? "Something went wrong while drafting. The server log has the details."}
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <form onSubmit={submitKeepingValues(retry)}>
          <input type="hidden" name="draftId" value={draftId} />
          <Button type="submit" size="lg" disabled={retrying || discarding}>
            <RotateCcw aria-hidden />
            {retrying ? "Starting again..." : "Try again"}
          </Button>
        </form>
        <form onSubmit={submitKeepingValues(discard)}>
          <input type="hidden" name="draftId" value={draftId} />
          <Button type="submit" size="lg" variant="ghost" disabled={retrying || discarding}>
            {discarding ? "Discarding..." : "Discard the draft"}
          </Button>
        </form>
        <Link
          href={manualHref}
          className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          Edit by hand instead
        </Link>
      </div>
      {state.status === "idle" ? null : <FormMessage state={state} className="mt-4" />}
    </section>
  );
}
