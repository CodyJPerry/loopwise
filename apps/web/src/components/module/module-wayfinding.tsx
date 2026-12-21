import Link from "next/link";
import { ArrowLeft, ArrowRight, Lock, RotateCcw } from "lucide-react";
import { InlineMarkdown } from "@/components/lesson/lesson-body";
import { buttonVariants } from "@/components/ui/button";
import { plural } from "@/lib/format";
import type { NextStep } from "@/lib/next-step";
import type { LearningPathView } from "@/server/services/generation";

type PathModule = LearningPathView["modules"][number];

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * The step's status as a sentence. A lesson to read adds its estimate, so "Read lesson" says how
 * long it takes: "Lesson 2 of 4: Terminal vs Node. About 8 minutes."
 */
export function stepStatusText(step: Pick<NextStep, "status" | "lesson">): string {
  const minutes = step.lesson?.minutes;
  return minutes ? `${step.status}. About ${plural(minutes, "minute")}.` : `${step.status}.`;
}
const textLink = "font-semibold text-primary hover:text-primary-hover hover:underline";

/**
 * The module page's answer to "what now?": one primary button (the same decision as the topic
 * page's Continue card), room for a secondary action beside it, and the status in words.
 */
export function NextStepLine({
  step,
  mastered,
  next,
  topicId,
  needsWork = 0,
  children,
}: {
  step: NextStep | null;
  mastered: boolean;
  next: PathModule | undefined;
  topicId: string;
  /** Concepts in this module flagged in review; links to the refresher block. */
  needsWork?: number;
  /** Secondary actions shown after the primary button, such as More practice. */
  children?: React.ReactNode;
}) {
  return (
    <div className="space-y-3">
      <NextStepBody step={step} mastered={mastered} next={next} topicId={topicId}>
        {children}
      </NextStepBody>
      {needsWork > 0 ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <RotateCcw aria-hidden className="size-4 text-status-action" />
          <span className="font-semibold text-status-action">Needs work:</span>
          <a href="#refresher" className={textLink}>
            {plural(needsWork, "concept")}, see the refresher
          </a>
        </p>
      ) : null}
    </div>
  );
}

function NextStepBody({
  step,
  mastered,
  next,
  topicId,
  children,
}: {
  step: NextStep | null;
  mastered: boolean;
  next: PathModule | undefined;
  topicId: string;
  children?: React.ReactNode;
}) {
  const primary = buttonVariants({ size: "lg" });
  if (mastered) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        {next && next.state !== "locked" ? (
          <Link href={`/topics/${topicId}/modules/${next.id}`} className={primary}>
            Go to module {next.position}
          </Link>
        ) : next ? (
          <p className="text-sm text-muted-foreground">
            Module {next.position} is still locked: {next.reasons[0] ?? "see the path"}.
          </p>
        ) : (
          <Link href={`/topics/${topicId}#mastery`} className={primary}>
            Review your concept scores
          </Link>
        )}
        {children}
        {next && next.state !== "locked" ? (
          <p className="w-full text-sm text-muted-foreground">Next up: {next.title}.</p>
        ) : !next ? (
          <p className="w-full text-sm text-muted-foreground">That was the last module.</p>
        ) : null}
      </div>
    );
  }
  if (!step) return children ? <div className="flex flex-wrap gap-3">{children}</div> : null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Link href={step.href} className={primary}>
        {step.action}
      </Link>
      {children}
      <p aria-live="polite" className="w-full text-sm text-muted-foreground">
        <InlineMarkdown text={stepStatusText(step)} links={false} />
      </p>
    </div>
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
  if (!mod) return null;
  const Arrow = direction === "previous" ? ArrowLeft : ArrowRight;
  const label = `${direction === "previous" ? "Previous" : "Next"}, module ${mod.position}`;
  if (mod.state === "locked") {
    return (
      <li className="flex items-start gap-2.5 text-ink-muted">
        <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0">
          <span className="block text-[0.8125rem]">{label} is locked</span>
          <span className="block text-sm font-semibold">{mod.title}</span>
          {mod.reasons[0] ? (
            <span className="block text-[0.8125rem]">
              {lowerFirst(mod.reasons[0].replace(/\.$/, ""))}.
            </span>
          ) : null}
        </span>
      </li>
    );
  }
  return (
    <li>
      <Link
        href={`/topics/${topicId}/modules/${mod.id}`}
        rel={direction === "previous" ? "prev" : "next"}
        className="group flex items-start gap-2.5"
      >
        <Arrow aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        <span className="min-w-0">
          <span className="block text-[0.8125rem] text-muted-foreground">{label}</span>
          <span className="block text-sm font-semibold group-hover:text-primary group-hover:underline">
            {mod.title}
          </span>
        </span>
      </Link>
    </li>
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
    <nav aria-label="Other modules" className="px-1">
      <ul className="space-y-4">
        <Neighbour mod={previous} topicId={path.topicId} direction="previous" />
        <Neighbour mod={next} topicId={path.topicId} direction="next" />
      </ul>
    </nav>
  );
}
