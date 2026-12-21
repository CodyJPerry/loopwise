import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { IntakeStep, SubjectStep, WizardSteps } from "@/components/programs/draft-wizard";
import { ManualProgramForm } from "@/components/programs/new-program-form";
import { getConfig } from "@/config";
import { PROGRAM_DEPTHS, type ProgramDepth } from "@/lib/course-state";
import { settled } from "@/lib/settled";
import { SUBJECT_MAX_LENGTH } from "@/lib/subjects";
import { listSubjects } from "@/server/services/library";

export const dynamic = "force-dynamic";

type Param = string | string[] | undefined;
type SearchParams = Promise<{ subject?: Param; depth?: Param; step?: Param; mode?: Param }>;

const one = (v: Param): string => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

const LINK = "font-semibold text-primary underline-offset-4 hover:underline";

/**
 * New program: a two-step wizard (subject and depth, then the intake) that starts a Claude draft,
 * with "Edit by hand" for the manual form. All of it is URL state: `?subject=`, `?depth=`,
 * `?step=2` and `?mode=manual`. Learn's add box links straight to step 2.
 */
export default async function NewProgramPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const subject = one(params.subject).slice(0, SUBJECT_MAX_LENGTH);
  const rawDepth = one(params.depth);
  const depth: ProgramDepth = (PROGRAM_DEPTHS as readonly string[]).includes(rawDepth)
    ? (rawDepth as ProgramDepth)
    : "working";
  const manual = one(params.mode) === "manual";
  // Step 2 needs a subject; without one the wizard starts at step 1.
  const step: 1 | 2 = one(params.step) === "2" && subject !== "" ? 2 : 1;
  // Suggestions only: the form still works if the library cannot be read.
  const subjects = ((await settled(listSubjects(), "library subjects")) ?? []).map(
    (s) => s.subject,
  );

  const keep = new URLSearchParams();
  if (subject) keep.set("subject", subject);
  if (rawDepth) keep.set("depth", depth);
  const manualHref = `/programs/new?${new URLSearchParams([...keep, ["mode", "manual"]]).toString()}`;
  const draftHref = keep.size > 0 ? `/programs/new?${keep.toString()}` : "/programs/new";

  return (
    <div className="space-y-10">
      <header className="reveal space-y-3">
        <Link
          href="/learn?show=programs"
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4" />
          Learn
        </Link>
        <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] sm:text-[3.25rem]">
          New program
        </h1>
        <p className="max-w-[40rem] text-[1.0625rem] text-muted-foreground">
          {manual
            ? "Type the courses yourself. Each course becomes a topic when you start it, and the next one opens when it is completed."
            : "Name a subject and a depth. Claude drafts a goal, ordered courses and a capstone; you review and edit it before anything is created."}
        </p>
      </header>

      {manual ? (
        <div className="space-y-6">
          <p className="text-sm text-muted-foreground">
            Rather have a draft to start from?{" "}
            <Link href={draftHref} className={LINK}>
              Let Claude draft it
            </Link>
          </p>
          <ManualProgramForm subjects={subjects} initialSubject={subject} />
        </div>
      ) : (
        <div className="reveal space-y-6" style={{ "--i": 1 } as React.CSSProperties}>
          <WizardSteps step={step} />
          {step === 1 ? (
            <SubjectStep subjects={subjects} subject={subject} depth={depth} />
          ) : (
            <IntakeStep
              subject={subject}
              depth={depth}
              defaultHoursPerWeek={getConfig().study.weeklyGoalHours}
            />
          )}
          <p className="text-sm text-muted-foreground">
            Rather type the courses yourself?{" "}
            <Link href={manualHref} className={LINK}>
              Edit by hand
            </Link>
          </p>
        </div>
      )}
    </div>
  );
}
