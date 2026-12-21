import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CircleCheck, ExternalLink } from "lucide-react";
import { Meter } from "@/components/coach/meter";
import { SubjectChips } from "@/components/library/subject-chips";
import { SectionError } from "@/components/page-section";
import { getProgram, type ProgramDetail } from "@/server/services/programs";
import { siteLabel } from "@/components/programs/site-label";
import { ProgramCourses } from "@/components/programs/program-courses";
import { PlanCheckPanel } from "@/components/programs/replan-card";
import { decidePlanCheck } from "@/lib/plan-check";
import { listReplans } from "@/server/services/program-replans";
import { DeleteProgram, ProgramSettings } from "@/components/programs/program-settings";
import { depthLabel } from "@/lib/program-view";
import { settled } from "@/lib/settled";
import { listLibrary, listSubjects } from "@/server/services/library";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ start?: string | string[] }>;

const isNotFound = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "not_found";

async function loadProgram(id: string): Promise<ProgramDetail> {
  try {
    return await getProgram(id);
  } catch (error) {
    if (isNotFound(error)) notFound();
    throw error;
  }
}

export default async function ProgramPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { id } = await params;
  const { start } = await searchParams;
  const startId = (Array.isArray(start) ? start[0] : start) ?? null;

  const [program, entries, subjects, replans] = await Promise.all([
    loadProgram(id),
    settled(listLibrary(), "library"),
    settled(listSubjects(), "library subjects"),
    settled(listReplans(id), "plan checks"),
  ]);
  const ratio = program.courseCount === 0 ? 0 : program.completedCount / program.courseCount;
  const companion = program.companion ?? null;
  const watchedRatio =
    companion && companion.lessonCount > 0 ? companion.watchedCount / companion.lessonCount : 0;
  const unit = companion ? "sections" : "courses";
  const goalChecks = program.goalChecks ?? [];
  const drafted = program.drafted === true;
  const planCheck = decidePlanCheck({
    drafted,
    companion: companion !== null,
    courses: program.courses,
    replans: replans ?? [],
  });

  return (
    <div className="space-y-10">
      <header className="reveal space-y-4">
        <Link
          href="/learn?show=programs"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4" />
          Learn
        </Link>
        <div className="space-y-2">
          <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] text-balance sm:text-[3.25rem]">
            {program.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SubjectChips subjects={[program.subject]} />
            <span className="font-mono text-xs text-ink-muted">{depthLabel(program.depth)}</span>
          </div>
          {companion ? (
            <p className="pt-1 text-[0.9375rem]">
              Companion to{" "}
              <a
                href={companion.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-4 hover:underline"
              >
                {program.title} on {siteLabel(companion.site)}
                <ExternalLink aria-hidden className="size-3.5" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </p>
          ) : null}
          {program.goal ? (
            <p className="max-w-[40rem] pt-1 text-[1.0625rem] text-muted-foreground">
              {program.goal}
            </p>
          ) : null}
          {goalChecks.length > 0 ? (
            <div className="max-w-[40rem] pt-2">
              <h2 className="text-xs font-semibold text-ink-muted">Done when</h2>
              <ul className="mt-1.5 space-y-1.5">
                {goalChecks.map((check) => (
                  <li key={check} className="flex items-start gap-2 text-[0.9375rem]">
                    <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span className="min-w-0">{check}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="grid max-w-[40rem] gap-5 pt-1 sm:grid-cols-2">
          {companion ? (
            <div className="space-y-2">
              <p className="text-sm">
                <span className="font-bold tabular-nums">
                  {companion.watchedCount} of {companion.lessonCount}
                </span>{" "}
                <span className="text-muted-foreground">lessons watched</span>
              </p>
              <Meter
                value={watchedRatio}
                label="Lessons watched"
                valueText={`${companion.watchedCount} of ${companion.lessonCount} lessons watched`}
              />
            </div>
          ) : null}
          <div className="space-y-2">
            <p className="text-sm">
              <span className="font-bold tabular-nums">
                {program.completedCount} of {program.courseCount}
              </span>{" "}
              <span className="text-muted-foreground">{unit} completed</span>
            </p>
            <Meter
              value={ratio}
              label={`${companion ? "Sections" : "Courses"} completed`}
              valueText={`${program.completedCount} of ${program.courseCount} ${unit} completed`}
            />
          </div>
        </div>
      </header>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
        <div className="min-w-0 space-y-4">
          {entries === null ? <SectionError what="library (needed to start a course)" /> : null}
          {drafted && replans === null ? <SectionError what="plan checks" /> : null}
          {/* Without the checks it cannot tell whether this course was already checked. */}
          {replans === null ? null : (
            <PlanCheckPanel programId={program.id} state={planCheck} courses={program.courses} />
          )}
          <ProgramCourses
            programId={program.id}
            subject={program.subject}
            courses={program.courses}
            entries={entries ?? []}
            startId={startId}
            companionSite={companion?.site ?? null}
          />
        </div>

        <aside aria-label="Program settings" className="flex flex-col gap-5">
          <section
            aria-labelledby="settings-heading"
            className="rounded-xl border border-border bg-card p-5 sm:p-6"
          >
            <h2
              id="settings-heading"
              className="mb-4 text-[1.0625rem] font-bold tracking-[-0.01em]"
            >
              Settings
            </h2>
            <ProgramSettings program={program} subjects={(subjects ?? []).map((s) => s.subject)} />
          </section>
          <section
            aria-labelledby="danger-heading"
            className="rounded-xl border border-border bg-card p-5 sm:p-6"
          >
            <h2 id="danger-heading" className="text-[1.0625rem] font-bold tracking-[-0.01em]">
              Delete
            </h2>
            <p className="mt-1 mb-3 text-sm text-muted-foreground">
              Removes the program and its course list. Started topics are kept.
            </p>
            <DeleteProgram program={program} />
          </section>
        </aside>
      </div>
    </div>
  );
}
