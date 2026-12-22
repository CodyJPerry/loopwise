"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Lock, Pencil, Trophy } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { LockedCard } from "@/components/coach/locked-card";
import { ModuleBar } from "@/components/coach/module-bar";
import { StatusPill } from "@/components/coach/status-pill";
import { CompanionSection } from "@/components/programs/companion-lessons";
import { CourseListEditor } from "@/components/programs/course-list-editor";
import { CourseProject } from "@/components/programs/course-project";
import { updatePlannedCoursesAction } from "@/server/actions/programs";
import type { ProjectSummary } from "@/lib/project-view";
import type { CourseView } from "@/server/services/programs";
import { StartCourseDialog } from "@/components/programs/start-course-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { IDLE } from "@/lib/action-state";
import { courseStateLabel, isStarted, startRequest } from "@/lib/program-view";
import { submitKeepingValues } from "@/lib/submit-keeping-values";
import { cn } from "@/lib/utils";
import type { LibraryEntry } from "@/server/services/library";

const DISC: Record<CourseView["state"], string> = {
  completed: "bg-primary text-primary-foreground",
  "in-progress": "bg-card text-primary ring-2 ring-primary",
  ready: "bg-teal-soft text-primary",
  locked: "border-[1.5px] border-dashed border-locked bg-background text-muted-foreground",
};

/**
 * A drafted course's objectives, hours and why it sits here. Hand-typed courses have none of
 * these, so it renders nothing for them.
 */
export function CourseOutline({
  course,
  className,
}: {
  course: Pick<CourseView, "objectives" | "hours" | "whyHere">;
  className?: string;
}) {
  const objectives = course.objectives ?? [];
  const hours = course.hours ?? null;
  if (objectives.length === 0 && hours === null && !course.whyHere) return null;
  return (
    <div className={cn("space-y-2", className)}>
      {objectives.length > 0 ? (
        <div>
          <p className="text-xs font-semibold text-ink-muted">You will be able to</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4.5 text-sm text-foreground marker:text-primary/60">
            {objectives.map((objective) => (
              <li key={objective}>{objective}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {hours !== null || course.whyHere ? (
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-muted-foreground">
          {hours !== null ? (
            <span className="font-mono text-xs text-ink-muted">About {hours} h</span>
          ) : null}
          {course.whyHere ? <span>{course.whyHere}</span> : null}
        </p>
      ) : null}
    </div>
  );
}

const PROJECT_TO_FINISH = "Project to finish";

/** Every module is mastered and only the project keeps the course in progress. */
export const awaitsProject = (
  course: Pick<CourseView, "state" | "progress" | "project">,
): boolean =>
  course.state === "in-progress" &&
  course.project !== undefined &&
  !course.project.companionFinal &&
  course.project.state !== "met" &&
  course.progress !== null &&
  course.progress.moduleCount > 0 &&
  course.progress.masteredCount >= course.progress.moduleCount;

/** The companion's one final project: the last section's project, shown as its own step. */
export const companionFinalProject = (courses: CourseView[]): ProjectSummary | null => {
  const project = courses.at(-1)?.project;
  return project?.companionFinal ? project : null;
};

/** The final project's disc, in the course disc vocabulary. */
const finalDisc = (p: ProjectSummary): CourseView["state"] =>
  p.lockedReason !== null
    ? "locked"
    : p.state === "met"
      ? "completed"
      : p.state === "no-brief"
        ? "ready"
        : "in-progress";

/**
 * The companion Final project after the last section. It never gates anything: sections complete
 * on lessons and topics alone, so this row has no lock reason of its own beyond "start the last
 * section first" (shown inside the project block) and no "needed to finish" copy.
 */
function FinalProjectRow({ project }: { project: ProjectSummary }) {
  const disc = finalDisc(project);
  const headingId = "companion-final-project";
  return (
    <li aria-labelledby={headingId} className="relative flex gap-4 sm:gap-5">
      <div className="relative flex w-11 shrink-0 justify-center">
        <span
          aria-hidden
          className={cn(
            "relative z-10 flex size-11 items-center justify-center rounded-full",
            DISC[disc],
          )}
        >
          {disc === "completed" ? <Check className="size-5" /> : <Trophy className="size-5" />}
        </span>
      </div>
      <div
        className={cn(
          "min-w-0 flex-1 rounded-xl border bg-card px-4 py-4 sm:px-5",
          disc === "locked"
            ? "border-[1.5px] border-dashed border-locked"
            : "border-primary/35 shadow-[0_1px_2px_rgb(23_32_30/0.04)]",
        )}
      >
        <p className="text-[0.8125rem] font-bold text-primary">After the last section</p>
        <h3
          id={headingId}
          className="text-[1.0625rem] leading-snug font-bold tracking-[-0.01em] text-balance"
        >
          Final project
          {disc === "locked" ? <span className="sr-only">, not open yet</span> : null}
        </h3>
        <p className="mt-1 text-sm text-pretty text-muted-foreground">
          One build that puts the whole course to work. It is optional: watching and sections carry
          on without it.
        </p>
        {project.lockedReason !== null ? (
          // Same strip as a locked section's reason: nothing to open yet.
          <p className="mt-3 flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2.5 text-sm text-muted-foreground">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{project.lockedReason}</span>
          </p>
        ) : (
          <CourseProject project={project} position={0} showKind={false} className="mt-3" />
        )}
      </div>
    </li>
  );
}

function CourseRow({
  course,
  last,
  site,
  onStart,
}: {
  course: CourseView;
  last: boolean;
  /** Set for a companion program: the row shows its lessons and Watched toggles. */
  site: string | null;
  onStart: (course: CourseView, opener: HTMLButtonElement) => void;
}) {
  const label = awaitsProject(course) ? PROJECT_TO_FINISH : courseStateLabel(course);
  const headingId = `course-${course.id}`;

  return (
    <li
      // A locked row is named by its LockedCard title ("..., locked"); the others by their heading.
      aria-labelledby={course.state === "locked" && site === null ? undefined : headingId}
      className="relative flex gap-4 pb-4 last:pb-0 sm:gap-5"
    >
      {/* The path: a disc per course joined by a line, solid where the path is behind you. */}
      <div className="relative flex w-11 shrink-0 justify-center">
        <span
          aria-hidden
          className={cn(
            "relative z-10 flex size-11 items-center justify-center rounded-full font-bold tabular-nums",
            DISC[course.state],
          )}
        >
          {course.state === "completed" ? <Check className="size-5" /> : course.position}
        </span>
        {last ? null : (
          <span
            aria-hidden
            className={cn(
              "absolute top-11 -bottom-4 w-0.5",
              course.state === "completed" ? "bg-primary" : "bg-border",
            )}
          />
        )}
      </div>

      <div className="min-w-0 flex-1">
        {site !== null ? (
          <CompanionSection
            course={course}
            site={site}
            headingId={headingId}
            onAddSources={onStart}
          />
        ) : course.state === "locked" ? (
          <LockedCard
            title={`Course ${course.position}: ${course.title}`}
            reason={
              <>
                <p>{course.reasons.join(" ") || "Opens when the course before it is completed."}</p>
                <CourseOutline course={course} className="mt-3" />
                {course.project ? (
                  <CourseProject
                    project={course.project}
                    position={course.position}
                    locked
                    className="mt-3"
                  />
                ) : null}
              </>
            }
          />
        ) : (
          <div
            className={cn(
              "rounded-xl border bg-card px-5 py-4 shadow-[0_1px_2px_rgb(23_32_30/0.04)]",
              course.state === "in-progress" || course.state === "ready"
                ? "border-primary/35"
                : "border-border",
            )}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
              <div className="min-w-0 flex-1">
                <p className="text-[0.8125rem] font-bold text-primary">
                  Course {course.position}
                  {course.kind === "capstone" ? (
                    <>
                      <span aria-hidden> · </span>
                      <span className="sr-only">, </span>Capstone
                    </>
                  ) : null}
                </p>
                <h3
                  id={headingId}
                  className="text-[1.0625rem] leading-snug font-bold tracking-[-0.01em] text-balance"
                >
                  {course.title}
                </h3>
                {course.goal ? (
                  <p className="mt-1 text-sm text-muted-foreground">{course.goal}</p>
                ) : null}
                <CourseOutline course={course} className="mt-3" />
              </div>
              <StatusPill
                status={course.state === "completed" ? "mastered" : "open"}
                label={label}
                className="self-start"
              />
            </div>

            {course.state === "in-progress" && course.progress ? (
              <div className="mt-4 space-y-2">
                {course.progress.label ? (
                  <p className="text-sm text-muted-foreground">{course.progress.label}</p>
                ) : null}
                <ModuleBar
                  moduleCount={course.progress.moduleCount}
                  masteredCount={course.progress.masteredCount}
                  currentPosition={
                    course.progress.masteredCount < course.progress.moduleCount
                      ? course.progress.masteredCount + 1
                      : null
                  }
                />
              </div>
            ) : null}

            {/* The gate's reason a mastered course is not completed yet (its project). */}
            {course.state === "in-progress" && course.reasons.length > 0 ? (
              <p className="mt-3 text-sm font-medium">{course.reasons.join(" ")}</p>
            ) : null}

            {course.project ? (
              <CourseProject project={course.project} position={course.position} className="mt-4" />
            ) : null}

            <div className="mt-4 flex flex-wrap items-center gap-3 empty:hidden">
              {course.state === "in-progress" && course.topicId ? (
                <Link href={`/topics/${course.topicId}`} className={buttonVariants()}>
                  Continue
                  <span className="sr-only"> course {course.position}</span>
                </Link>
              ) : null}
              {course.state === "ready" ? (
                <Button type="button" onClick={(e) => onStart(course, e.currentTarget)}>
                  Start this course
                </Button>
              ) : null}
              {course.state === "completed" && course.topicId ? (
                <Link
                  href={`/topics/${course.topicId}`}
                  className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
                >
                  Open topic
                  <span className="sr-only"> for course {course.position}</span>
                </Link>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/** Edit mode: started courses stay fixed, the planned tail can be renamed, moved, added, removed. */
function EditCourses({
  programId,
  courses,
  onDone,
}: {
  programId: string;
  courses: CourseView[];
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState(updatePlannedCoursesAction, IDLE);
  const started = courses.filter(isStarted);
  const planned = courses.filter((c) => !isStarted(c));
  const errors = state.status === "error" ? (state.fieldErrors ?? {}) : {};

  useEffect(() => {
    if (state.status === "success") onDone();
  }, [state, onDone]);

  return (
    <form onSubmit={submitKeepingValues(action)} className="space-y-5">
      <input type="hidden" name="programId" value={programId} />
      <p className="text-sm text-muted-foreground">
        Courses that have started keep their place. Plan, reorder or remove the ones after them.
      </p>
      <CourseListEditor
        fixed={started.map((c) => ({
          position: c.position,
          title: c.title,
          status: courseStateLabel(c),
        }))}
        initial={planned.map((c) => ({ id: c.id, title: c.title, goal: c.goal ?? "" }))}
        minRows={started.length > 0 ? 0 : 1}
        error={errors.courses}
      />
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Save courses"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {state.status === "error" ? <FormMessage state={state} className="basis-full" /> : null}
      </div>
    </form>
  );
}

/**
 * The program's courses as a vertical path, with the start dialog and an "Edit courses" mode.
 * `startId` comes from `?start=`: a ready course opens the dialog at once (Today links here).
 */
export function ProgramCourses({
  programId,
  subject,
  courses,
  entries,
  startId,
  companionSite = null,
}: {
  programId: string;
  subject: string;
  courses: CourseView[];
  entries: LibraryEntry[];
  startId: string | null;
  /**
   * Set for a companion program: sections come from the course outline, so they cannot be
   * edited, and starting one needs no library pick.
   */
  companionSite?: string | null;
}) {
  const companion = companionSite !== null;
  const finalProject = companion ? companionFinalProject(courses) : null;
  const request = startRequest(courses, startId);
  const [starting, setStarting] = useState<CourseView | null>(
    request?.kind === "open" ? request.course : null,
  );
  const [notice, setNotice] = useState(request?.kind === "blocked" ? request.message : null);
  const [editing, setEditing] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);

  function clearStartParam() {
    if (window.location.search.includes("start=")) {
      window.history.replaceState(null, "", `/programs/${programId}`);
    }
  }

  function closeDialog() {
    setStarting(null);
    clearStartParam();
    (opener.current ?? headingRef.current)?.focus();
    opener.current = null;
  }

  const doneEditing = () => {
    setEditing(false);
    requestAnimationFrame(() => editRef.current?.focus());
  };

  return (
    <section aria-labelledby="courses-heading" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="courses-heading"
          ref={headingRef}
          tabIndex={-1}
          className="text-[1.0625rem] font-bold tracking-[-0.01em] outline-none"
        >
          {editing ? "Edit courses" : companion ? "Sections" : "Courses"}
        </h2>
        {editing || companion ? null : (
          <Button
            ref={editRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setEditing(true)}
          >
            <Pencil aria-hidden />
            Edit courses
          </Button>
        )}
      </div>

      {notice ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border-[1.5px] border-dashed border-locked px-4 py-3 text-sm"
        >
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1 text-muted-foreground">{notice}</p>
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              clearStartParam();
            }}
            className="shrink-0 rounded text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {editing && !companion ? (
        <EditCourses programId={programId} courses={courses} onDone={doneEditing} />
      ) : (
        <ol className="reveal" style={{ "--i": 2 } as React.CSSProperties}>
          {courses.map((c, i) => (
            <CourseRow
              key={c.id}
              course={c}
              // The final project continues the path past the last section.
              last={i === courses.length - 1 && finalProject === null}
              site={companionSite}
              onStart={(course, button) => {
                opener.current = button;
                setStarting(course);
              }}
            />
          ))}
          {finalProject ? <FinalProjectRow project={finalProject} /> : null}
        </ol>
      )}

      <StartCourseDialog
        key={starting?.id ?? "closed"}
        course={starting}
        subject={subject}
        entries={entries}
        optional={companion}
        onClose={closeDialog}
      />
    </section>
  );
}
