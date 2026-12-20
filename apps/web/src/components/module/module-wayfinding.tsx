import Link from "next/link";
import { ArrowLeft, ArrowRight, Lock, RotateCcw } from "lucide-react";
import { plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { NextStep } from "@/lib/next-step";
import type { LearningPathView } from "@/server/services/generation";

type PathModule = LearningPathView["modules"][number];

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The module page's answer to "what now?", matching the topic page's Continue button. */
export function NextStepLine({
  step,
  mastered,
  next,
  topicId,
  needsWork = 0,
}: {
  step: NextStep | null;
  mastered: boolean;
  next: PathModule | undefined;
  topicId: string;
  /** Concepts in this module flagged in review; links to the refresher block. */
  needsWork?: number;
}) {
  const line = <NextStepBody step={step} mastered={mastered} next={next} topicId={topicId} />;
  if (needsWork === 0) return line;
  return (
    <div className="space-y-2">
      {line}
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md border border-margin/35 bg-margin/5 px-4 py-2.5">
        <span className={STEP_LABEL}>
          <RotateCcw aria-hidden className="mr-1.5 inline size-3 -translate-y-px" />
          Needs work
        </span>
        <a
          href="#refresher"
          className="underline decoration-margin underline-offset-4 hover:decoration-2"
        >
          {plural(needsWork, "concept")}, see the refresher
        </a>
      </p>
    </div>
  );
}

const STEP_LABEL = "font-mono text-[0.7rem] tracking-[0.12em] text-margin uppercase";

function NextStepBody({
  step,
  mastered,
  next,
  topicId,
}: {
  step: NextStep | null;
  mastered: boolean;
  next: PathModule | undefined;
  topicId: string;
}) {
  const label = STEP_LABEL;
  if (mastered) {
    return (
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md border border-status-ready/30 bg-status-ready/5 px-4 py-3">
        <span className={label}>Next step</span>
        {next && next.state !== "locked" ? (
          <Link
            href={`/topics/${topicId}/modules/${next.id}`}
            className="font-display text-lg underline decoration-margin underline-offset-4"
          >
            Module {next.position}, {next.title} →
          </Link>
        ) : next ? (
          <span>
            Module {next.position} is still locked: {next.reasons[0] ?? "see the path"}.
          </span>
        ) : (
          <Link
            href={`/topics/${topicId}#mastery`}
            className="underline decoration-margin underline-offset-4"
          >
            That was the last module. Review your mastery →
          </Link>
        )}
      </p>
    );
  }
  if (!step) return null;
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md border border-foreground/15 bg-card/70 px-4 py-3">
      <span className={label}>Next step</span>
      <span className="min-w-0 flex-1">{step.status}.</span>
      <Link
        href={step.href}
        className="font-display text-lg underline decoration-margin underline-offset-4 hover:decoration-2"
      >
        {step.action} →
      </Link>
    </p>
  );
}

function Neighbour({
  mod,
  topicId,
  direction,
}: {
  mod: PathModule | undefined;
  topicId: string;
  direction: "previous" | "next";
}) {
  const align = direction === "next" ? "items-end text-right" : "items-start";
  if (!mod) return <span />;
  const body = (
    <>
      <span className="flex items-center gap-1.5 font-mono text-[0.68rem] tracking-wide text-muted-foreground uppercase">
        {direction === "previous" ? <ArrowLeft aria-hidden className="size-3" /> : null}
        {direction === "previous" ? "Previous" : "Next"} · Module {mod.position}
        {mod.state === "locked" ? <Lock aria-hidden className="size-3" /> : null}
        {direction === "next" ? <ArrowRight aria-hidden className="size-3" /> : null}
      </span>
      <span className="font-display text-lg leading-snug">{mod.title}</span>
      {mod.state === "locked" ? (
        <span className="text-sm italic">
          Locked: {lowerFirst((mod.reasons[0] ?? "").replace(/\.$/, ""))}
        </span>
      ) : null}
    </>
  );
  if (mod.state === "locked") {
    return (
      <div className={cn("flex max-w-[22rem] flex-col gap-0.5 text-muted-foreground/80", align)}>
        {body}
      </div>
    );
  }
  return (
    <Link
      href={`/topics/${topicId}/modules/${mod.id}`}
      rel={direction === "previous" ? "prev" : "next"}
      className={cn(
        "group flex max-w-[22rem] flex-col gap-0.5 hover:[&>span:nth-child(2)]:underline",
        align,
      )}
    >
      {body}
    </Link>
  );
}

/** Previous and next modules; a locked neighbour is shown, with its reason, but not linked. */
export function ModuleNeighbours({
  path,
  moduleId,
}: {
  path: LearningPathView | null;
  moduleId: string;
}) {
  if (!path) return null;
  const index = path.modules.findIndex((m) => m.id === moduleId);
  if (index === -1) return null;
  const previous = path.modules[index - 1];
  const next = path.modules[index + 1];
  if (!previous && !next) return null;
  return (
    <nav
      aria-label="Other modules"
      className="flex flex-wrap justify-between gap-6 border-t border-border pt-6"
    >
      <Neighbour mod={previous} topicId={path.topicId} direction="previous" />
      <Neighbour mod={next} topicId={path.topicId} direction="next" />
    </nav>
  );
}
