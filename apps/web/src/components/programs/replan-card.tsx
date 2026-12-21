"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Minus, PencilLine, Plus } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { IDLE, type ActionState } from "@/lib/action-state";
import type { PlanCheckState } from "@/lib/plan-check";
import { cn } from "@/lib/utils";
import {
  acceptReplanAction,
  dismissReplanAction,
  requestReplanAction,
} from "@/server/actions/program-replans";
import type { CourseView } from "@/server/services/programs";
import type { ReplanChangeView, ReplanView } from "@/server/services/program-replans";

/** How often a running check refreshes the page. */
const POLL_MS = 5000;

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;
type CourseLookup = Map<string, Pick<CourseView, "title" | "goal" | "objectives" | "hours">>;

const hoursText = (hours: number) => `${hours} h`;

/** A one-button form for a server action, with its error under it. */
function ActionButton({
  action,
  fields,
  label,
  pendingLabel,
  variant = "default",
}: {
  action: Action;
  fields: Record<string, string>;
  label: string;
  pendingLabel: string;
  variant?: "default" | "outline" | "ghost";
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    <form action={formAction} className="contents">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" variant={variant} disabled={pending} className="min-h-11 sm:min-h-9">
        {pending ? pendingLabel : label}
      </Button>
      {state.status === "error" ? <FormMessage state={state} className="basis-full" /> : null}
    </form>
  );
}

/** Re-renders the page every few seconds while a check is queued or running. */
function useRefreshWhile(active: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [active, router]);
}

const OP_STYLE: Record<ReplanChangeView["op"], { icon: React.ReactNode; rail: string }> = {
  insert: { icon: <Plus className="size-4" />, rail: "bg-primary text-primary-foreground" },
  edit: { icon: <PencilLine className="size-4" />, rail: "bg-teal-soft text-primary" },
  remove: {
    icon: <Minus className="size-4" />,
    rail: "border-[1.5px] border-dashed border-locked bg-background text-muted-foreground",
  },
};

function changeHeading(change: ReplanChangeView): string {
  switch (change.op) {
    case "insert":
      return `Insert after Course ${change.afterPosition ?? "?"}: ${change.course?.title ?? "New course"}`;
    case "edit":
      return `Edit Course ${change.target?.position ?? "?"}: ${change.target?.title ?? ""}`;
    case "remove":
      return `Remove Course ${change.target?.position ?? "?"}: ${change.target?.title ?? ""}`;
  }
}

/** One field of an edit: what it is now, struck through, and what it becomes. */
function FieldDiff({ label, from, to }: { label: string; from?: string | null; to: string }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-3">
      <dt className="font-mono text-xs text-ink-muted sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 text-sm">
        {from ? (
          <>
            <del className="text-muted-foreground decoration-1">{from}</del>
            <span className="sr-only"> becomes </span>
            <span aria-hidden className="px-1.5 text-ink-muted">
              to
            </span>
          </>
        ) : null}
        <ins className="font-medium no-underline">{to}</ins>
      </dd>
    </div>
  );
}

function Objectives({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-0.5 pl-4.5 text-sm marker:text-primary/60">
      {items.map((o) => (
        <li key={o}>{o}</li>
      ))}
    </ul>
  );
}

function ChangeBody({ change, courses }: { change: ReplanChangeView; courses: CourseLookup }) {
  if (change.op === "insert" && change.course) {
    const c = change.course;
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          {c.goal} <span className="font-mono text-xs text-ink-muted">{hoursText(c.hours)}</span>
        </p>
        {c.objectives.length > 0 ? <Objectives items={c.objectives} /> : null}
      </div>
    );
  }
  if (change.op === "edit" && change.edit) {
    const now = change.target ? courses.get(change.target.courseId) : undefined;
    const e = change.edit;
    return (
      <dl className="space-y-1.5">
        {e.title ? <FieldDiff label="Title" from={change.target?.title} to={e.title} /> : null}
        {e.goal ? <FieldDiff label="Goal" from={now?.goal} to={e.goal} /> : null}
        {e.hours !== undefined ? (
          <FieldDiff
            label="Hours"
            from={now?.hours != null ? hoursText(now.hours) : null}
            to={hoursText(e.hours)}
          />
        ) : null}
        {e.objectives ? (
          <div className="grid gap-0.5 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-3">
            <dt className="font-mono text-xs text-ink-muted sm:pt-0.5">Objectives</dt>
            <dd className="min-w-0">
              <Objectives items={e.objectives} />
            </dd>
          </div>
        ) : null}
      </dl>
    );
  }
  return null;
}

function ChangeRow({ change, courses }: { change: ReplanChangeView; courses: CourseLookup }) {
  const style = OP_STYLE[change.op];
  return (
    <li className="flex gap-3.5">
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full",
          style.rail,
        )}
      >
        {style.icon}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <h4
          className={cn(
            "text-[0.9375rem] leading-snug font-bold text-balance",
            change.op === "remove" && "text-muted-foreground line-through decoration-1",
          )}
        >
          {changeHeading(change)}
        </h4>
        <ChangeBody change={change} courses={courses} />
        <p className="rounded-lg bg-muted px-3 py-2 text-sm">
          <span className="font-semibold">Why: </span>
          {change.reason}
        </p>
      </div>
    </li>
  );
}

function RunningCheck({ replan }: { replan: ReplanView }) {
  useRefreshWhile(true);
  return (
    <div role="status" className="flex items-start gap-3">
      <span
        aria-hidden
        className="mt-1.5 size-2.5 shrink-0 rounded-full bg-status-busy motion-safe:animate-pulse"
      />
      <div className="space-y-0.5">
        <p className="font-bold">
          Checking the plan against how Course {replan.afterPosition} went
        </p>
        <p className="text-sm text-muted-foreground">
          This takes a minute or two. The page updates itself.
        </p>
      </div>
    </div>
  );
}

function Proposal({ replan, courses }: { replan: ReplanView; courses: CourseLookup }) {
  const fields = { replanId: replan.id };
  const none = replan.changes.length === 0;
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <p className="text-[0.8125rem] font-bold text-primary">
          After Course {replan.afterPosition}
        </p>
        <h3 className="text-[1.0625rem] leading-snug font-bold tracking-[-0.01em]">
          {none
            ? "No changes needed"
            : `${replan.changes.length} suggested ${replan.changes.length === 1 ? "change" : "changes"}`}
        </h3>
        {replan.summary ? (
          <p className="max-w-[38rem] text-sm text-muted-foreground">{replan.summary}</p>
        ) : null}
      </div>
      {none ? null : (
        <ol className="space-y-5">
          {replan.changes.map((change, i) => (
            <ChangeRow key={i} change={change} courses={courses} />
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        {none ? (
          <ActionButton
            action={dismissReplanAction}
            fields={fields}
            label="Close check"
            pendingLabel="Closing..."
          />
        ) : (
          <>
            <ActionButton
              action={acceptReplanAction}
              fields={fields}
              label="Accept all"
              pendingLabel="Applying..."
            />
            <ActionButton
              action={dismissReplanAction}
              fields={fields}
              label="Dismiss"
              pendingLabel="Dismissing..."
              variant="ghost"
            />
          </>
        )}
        {none ? null : (
          <p className="basis-full text-xs text-muted-foreground">
            Accepting changes only courses you have not started.
          </p>
        )}
      </div>
    </div>
  );
}

function Offer({
  programId,
  offer,
}: {
  programId: string;
  offer: NonNullable<PlanCheckState<ReplanView>["offer"]>;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="text-[0.8125rem] font-bold text-primary">
          Course {offer.course.position} done
        </p>
        <p className="max-w-[38rem] text-sm text-muted-foreground">
          Claude compares how it went, concept by concept, with the courses still planned, and
          suggests at most 3 changes. One call. Nothing changes until you accept.
        </p>
      </div>
      {offer.lastError ? (
        <p className="text-sm text-status-failed">
          The last check did not finish: {offer.lastError}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton
          action={requestReplanAction}
          fields={{ programId, courseId: offer.course.id }}
          label="Check the plan against how this went"
          pendingLabel="Starting the check..."
          variant="outline"
        />
      </div>
    </div>
  );
}

/**
 * The program page's plan check: the offer after a completed course, any check in flight, and
 * proposals waiting for Accept all or Dismiss. Today links here with `#plan-check`.
 */
export function PlanCheckPanel({
  programId,
  state,
  courses,
}: {
  programId: string;
  state: PlanCheckState<ReplanView>;
  courses: CourseView[];
}) {
  const lookup: CourseLookup = new Map(courses.map((c) => [c.id, c]));
  const { open, offer, decided } = state;
  if (open.length === 0 && offer === null && decided === null) return null;

  const waiting = open.some((r) => r.status === "ready");
  return (
    <section
      id="plan-check"
      aria-labelledby="plan-check-heading"
      className={cn(
        "scroll-mt-6 space-y-5 rounded-xl border bg-card p-5 sm:p-6",
        waiting
          ? "border-primary/45 shadow-[0_18px_40px_-30px_rgb(15_118_110/0.45)]"
          : "border-border",
      )}
    >
      <h2 id="plan-check-heading" className="text-[1.0625rem] font-bold tracking-[-0.01em]">
        Plan check
      </h2>
      {open.map((replan) => (
        <div
          key={replan.id}
          className="border-t border-border pt-5 first-of-type:border-0 first-of-type:pt-0"
        >
          {replan.status === "ready" ? (
            <Proposal replan={replan} courses={lookup} />
          ) : (
            <RunningCheck replan={replan} />
          )}
        </div>
      ))}
      {offer ? <Offer programId={programId} offer={offer} /> : null}
      {decided && open.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          The check after Course {decided.position} was{" "}
          {decided.status === "accepted" ? "accepted, and the plan updated" : "dismissed"}. The next
          check comes after the next course you complete.
        </p>
      ) : null}
    </section>
  );
}
