import Link from "next/link";
import { SubjectChips } from "@/components/library/subject-chips";
import { Meter } from "@/components/coach/meter";
import type { ProgramSummary } from "@/server/services/programs";
import { buttonVariants } from "@/components/ui/button";
import { depthLabel, programContinue, programProgressLine } from "@/lib/program-view";
import { cn } from "@/lib/utils";

/**
 * One program on the Programs page: the title links to the program, the button goes straight to
 * the current course (its topic, or the start dialog when it is ready).
 */
export function ProgramCard({ program, index }: { program: ProgramSummary; index: number }) {
  const next = programContinue(program);
  const done = program.courseCount > 0 && program.completedCount === program.courseCount;
  const ratio = program.courseCount === 0 ? 0 : program.completedCount / program.courseCount;

  return (
    <li
      className="reveal flex flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-[0_1px_2px_rgb(23_32_30/0.04)] sm:p-[1.375rem]"
      style={{ "--i": index + 1 } as React.CSSProperties}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <SubjectChips subjects={[program.subject]} />
        <span className="font-mono text-xs text-ink-muted">{depthLabel(program.depth)}</span>
      </div>

      <div className="min-w-0">
        <h2 className="text-[1.3125rem] leading-snug font-bold tracking-[-0.015em] text-balance">
          <Link
            href={`/programs/${program.id}`}
            className="underline-offset-4 hover:text-primary hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {program.title}
          </Link>
        </h2>
        {program.current ? (
          <p className="mt-1 text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">
              Course {program.current.position}: {program.current.title}
            </span>
          </p>
        ) : null}
      </div>

      <div className="mt-auto space-y-2">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-muted-foreground">{programProgressLine(program)}</span>
        </div>
        <Meter
          value={ratio}
          label={`${program.title} courses completed`}
          valueText={`${program.completedCount} of ${program.courseCount} courses completed`}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={next.href}
          className={cn(buttonVariants({ variant: done ? "outline" : "default" }))}
        >
          {next.label}
          <span className="sr-only"> in {program.title}</span>
        </Link>
        {next.href !== `/programs/${program.id}` ? (
          <Link
            href={`/programs/${program.id}`}
            className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
          >
            All courses
            <span className="sr-only"> in {program.title}</span>
          </Link>
        ) : null}
      </div>
    </li>
  );
}
