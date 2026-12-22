import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Clock, Lock, RotateCcw, Sparkles } from "lucide-react";
import { Breadcrumbs, LEARN_CRUMB } from "@/components/breadcrumbs";
import { LessonBody } from "@/components/lesson/lesson-body";
import { renderLessonMarkdown } from "@/components/lesson/render";
import { Placeholder, Section } from "@/components/page-section";
import { DraftAutoRefresh } from "@/components/programs/draft-progress";
import { DifficultyBadge } from "@/components/projects/difficulty-badge";
import { ProjectAssets, Wireframe } from "@/components/projects/project-assets";
import { projectPageLabels } from "@/components/projects/project-labels";
import { ProjectPress } from "@/components/projects/project-press";
import { ProjectReview } from "@/components/projects/project-review";
import { ProjectStories } from "@/components/projects/project-stories";
import {
  SubmissionFailed,
  SubmissionHistory,
  SubmissionWaiting,
} from "@/components/projects/project-submissions";
import { SubmitForm } from "@/components/projects/submit-form";
import { projectHref, type ProjectView, type SubmissionView } from "@/lib/project-view";
import {
  regenerateProjectBriefAction,
  requestProjectBriefAction,
  retryProjectBriefAction,
} from "@/server/actions/projects";
import { getProjectForCourse, markReviewViewed } from "@/server/services/projects";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string; courseId: string }>;
type SearchParams = Promise<{ submission?: string | string[] }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isNotFound = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "not_found";

async function loadProject(programId: string, courseId: string): Promise<ProjectView> {
  if (!UUID.test(programId) || !UUID.test(courseId)) notFound();
  try {
    const view = await getProjectForCourse(courseId);
    if (view.programId !== programId) notFound();
    return view;
  } catch (error) {
    if (isNotFound(error)) notFound();
    throw error;
  }
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id, courseId } = await params;
  try {
    const view = await loadProject(id, courseId);
    return { title: view.brief?.title ?? projectPageLabels(view).eyebrow };
  } catch {
    return { title: "Project" };
  }
}

/** The submission whose review the page shows: `?submission=` when it is one of ours, else the newest. */
function shownSubmission(view: ProjectView, wanted: string | undefined): SubmissionView | null {
  return view.submissions.find((s) => s.id === wanted) ?? view.submissions[0] ?? null;
}

/**
 * A course's project, laid out the Frontend Mentor way: the brief and its user stories, the
 * assets, ideas to test yourself, then Submit solution and the story-by-story review. Every
 * Claude call here is an owner press; reading the page only marks a ready review as viewed.
 */
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { id, courseId } = await params;
  const query = await searchParams;
  const wanted = Array.isArray(query.submission) ? query.submission[0] : query.submission;
  const view = await loadProject(id, courseId);
  const brief = view.brief;
  const shown = shownSubmission(view, wanted);
  const latestReady = view.submissions.find((s) => s.status === "ready" && s.review);
  const resultsFrom = shown?.status === "ready" && shown.review ? shown : latestReady;

  if (shown?.status === "ready" && !shown.viewed) {
    // Today's "Your project review is ready" step ends once the review is seen here.
    await markReviewViewed(shown.id).catch(() => undefined);
  }

  const baseHref = projectHref(view.programId, view.courseId);
  const labels = projectPageLabels(view);
  const latest = view.submissions[0];

  return (
    <div className="space-y-10">
      <DraftAutoRefresh active={view.inFlight || view.briefStatus === "generating"} />

      <header className="reveal grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-12">
        <div className="space-y-3">
          <Breadcrumbs
            items={[
              LEARN_CRUMB,
              { label: view.programTitle, href: `/programs/${view.programId}` },
              { label: labels.crumb },
            ]}
          />
          <p
            className={
              view.kind === "capstone"
                ? "inline-flex rounded-full bg-primary px-2.5 py-0.5 text-xs font-bold text-primary-foreground"
                : "font-mono text-xs tracking-wide text-teal-ink"
            }
          >
            {labels.eyebrow}
          </p>
          <h1 className="text-[2.25rem] leading-[1.05] font-extrabold tracking-[-0.035em] text-balance sm:text-[3rem]">
            {brief?.title ??
              `Build something with ${view.companionFinal ? view.programTitle : view.courseTitle}`}
          </h1>
          {brief ? (
            <>
              <p className="max-w-[40rem] text-[1.0625rem] text-muted-foreground">{brief.pitch}</p>
              <div className="flex flex-wrap items-center gap-2">
                <DifficultyBadge difficulty={brief.difficulty} />
                <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-semibold">
                  <Clock aria-hidden className="size-3.5 text-ink-muted" />
                  About {brief.estimatedHours} h
                </span>
                {brief.skills.map((skill) => (
                  <span
                    key={skill}
                    className="rounded-full bg-muted px-2.5 py-1 font-mono text-xs text-muted-foreground"
                  >
                    {skill}
                  </span>
                ))}
              </div>
            </>
          ) : null}
        </div>
        {brief?.assets.wireframeDataUri ? (
          <div className="hidden lg:block">
            <Wireframe src={brief.assets.wireframeDataUri} title={brief.title} compact />
          </div>
        ) : null}
      </header>

      {view.companionFinal && view.unavailableReason && !brief ? (
        <FinalProjectLocked reason={view.unavailableReason} />
      ) : view.unavailableReason && !brief ? (
        <Placeholder>{view.unavailableReason}</Placeholder>
      ) : !brief ? (
        <BriefMissing view={view} />
      ) : (
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-12">
          <div className="min-w-0 space-y-8">
            {shown ? (
              <Section
                number={1}
                anchor="review"
                title={
                  shown.status === "ready"
                    ? "Your review"
                    : shown.status === "failed"
                      ? "The review did not finish"
                      : "Reviewing your solution"
                }
                aside={shown.id !== latest?.id ? "An earlier attempt" : undefined}
              >
                {shown.status === "ready" ? (
                  <ProjectReview submission={shown} stories={brief.stories} />
                ) : shown.status === "failed" ? (
                  <SubmissionFailed submission={shown} courseId={view.courseId} />
                ) : (
                  <SubmissionWaiting submission={shown} />
                )}
              </Section>
            ) : null}

            <Section number={2} anchor="brief" title="The brief">
              <div className="space-y-6">
                <LessonBody value={renderLessonMarkdown(brief.briefMarkdown)} />
                <ProjectStories stories={brief.stories} results={resultsFrom?.review?.stories} />
              </div>
            </Section>

            <Section number={3} anchor="assets" title="Assets" aside="Copy or download each file">
              <ProjectAssets brief={brief} />
            </Section>

            {brief.ideasToTestYourself.length > 0 ? (
              <Section number={4} anchor="ideas" title="Ideas to test yourself">
                <ul className="space-y-2">
                  {brief.ideasToTestYourself.map((idea) => (
                    <li key={idea} className="flex gap-2.5 text-[0.9375rem]">
                      <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                      {idea}
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}
          </div>

          <aside className="space-y-6 lg:sticky lg:top-6 lg:self-start">
            <SubmitPanel view={view} latest={latest ?? null} />
            {view.submissions.length > 1 ? (
              <section aria-labelledby="attempts-heading" className="space-y-2">
                <h2 id="attempts-heading" className="text-sm font-bold">
                  Attempts
                </h2>
                <SubmissionHistory
                  submissions={view.submissions}
                  shownId={shown?.id ?? null}
                  baseHref={baseHref}
                />
              </section>
            ) : null}
            {view.canRegenerate ? (
              <section aria-labelledby="regenerate-heading" className="space-y-2">
                <h2 id="regenerate-heading" className="text-sm font-bold">
                  Not the right project?
                </h2>
                <p className="text-sm text-muted-foreground">
                  You can ask for a different brief until you submit a solution.
                </p>
                <ProjectPress
                  action={regenerateProjectBriefAction}
                  fields={{ courseId: view.courseId }}
                  label="Regenerate brief"
                  pendingLabel="Starting..."
                  variant="outline"
                  icon={<RotateCcw aria-hidden />}
                />
              </section>
            ) : null}
          </aside>
        </div>
      )}
    </div>
  );
}

function BriefMissing({ view }: { view: ProjectView }) {
  if (view.briefStatus === "generating") {
    return (
      <section
        role="status"
        className="max-w-[44rem] rounded-2xl border border-border bg-card p-5 sm:p-7"
      >
        <p className="flex items-center gap-2 text-lg font-extrabold">
          <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-primary" />
          Writing your brief
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          Usually a minute or two. This page updates itself.
        </p>
      </section>
    );
  }
  if (view.briefStatus === "failed") {
    return (
      <section
        role="alert"
        className="max-w-[44rem] space-y-4 rounded-2xl border-[1.5px] border-status-action/50 bg-card p-5 sm:p-7"
      >
        <h2 className="text-xl font-extrabold tracking-[-0.02em]">
          The brief could not be written
        </h2>
        <p className="text-[0.9375rem] text-muted-foreground">
          {view.briefError ?? "Something went wrong. The server log has the details."}
        </p>
        <ProjectPress
          action={retryProjectBriefAction}
          fields={{ courseId: view.courseId }}
          label="Try again"
          pendingLabel="Starting again..."
          icon={<RotateCcw aria-hidden />}
        />
      </section>
    );
  }
  return (
    <section className="max-w-[44rem] space-y-4 rounded-2xl border-[1.5px] border-primary/40 bg-teal-soft/50 p-5 sm:p-7">
      <h2 className="text-xl font-extrabold tracking-[-0.02em]">Get the project brief</h2>
      <p className="text-[0.9375rem] text-muted-foreground">
        Claude writes a challenge for this course: a short brief, the user stories your solution
        must meet, sample data, a starter README and tests you run yourself. {completionNote(view)}
      </p>
      {view.canRequest ? (
        <ProjectPress
          action={requestProjectBriefAction}
          fields={{ courseId: view.courseId }}
          label="Get the project brief"
          pendingLabel="Starting..."
          icon={<Sparkles aria-hidden />}
        />
      ) : (
        <p className="text-sm font-semibold">
          {view.unavailableReason ?? "A brief cannot be requested right now."}
        </p>
      )}
    </section>
  );
}

/** What meeting the stories does. A companion final project gates nothing, so it says so. */
function completionNote(view: ProjectView): string {
  if (view.companionFinal) {
    return "It puts the whole course to work. Your sections finish on their lessons, so this project never locks or completes one.";
  }
  return view.kind === "capstone"
    ? "Meeting every required story completes the capstone course."
    : "Meeting every required story finishes the course and opens the next one.";
}

function submitNote(view: ProjectView): string {
  if (view.companionFinal) return "The review shows which stories you met.";
  return view.kind === "capstone"
    ? "Every required story must be met to complete the capstone."
    : "Every required story must be met to open the next course.";
}

function FinalProjectLocked({ reason }: { reason: string }) {
  return (
    <section
      aria-labelledby="final-locked-heading"
      className="max-w-[44rem] space-y-2 rounded-2xl border border-dashed border-border bg-muted/40 p-5 sm:p-7"
    >
      <h2
        id="final-locked-heading"
        className="flex items-center gap-2 text-xl font-extrabold tracking-[-0.02em]"
      >
        <Lock aria-hidden className="size-5 text-ink-muted" />
        Locked for now
      </h2>
      <p className="text-[0.9375rem] font-semibold">{reason}</p>
      <p className="text-sm text-muted-foreground">
        The final project opens once you start the last section. You can get its brief then.
      </p>
    </section>
  );
}

function SubmitPanel({ view, latest }: { view: ProjectView; latest: SubmissionView | null }) {
  const met = view.state === "met";
  return (
    <section
      aria-labelledby="submit-heading"
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <h2 id="submit-heading" className="text-[1.0625rem] font-bold">
        {latest ? "Improve solution" : "Submit solution"}
      </h2>
      <p className="mt-1 mb-4 text-sm text-muted-foreground">
        {met
          ? "Met. You can still improve it and ask for another review."
          : latest
            ? "Push your changes, then submit again for a fresh review."
            : `When your solution meets the stories, hand in its repo. ${submitNote(view)}`}
      </p>
      {view.canSubmit ? (
        <SubmitForm
          courseId={view.courseId}
          improving={latest !== null}
          defaults={
            latest
              ? {
                  repoUrl: latest.repoUrl,
                  branch: latest.ref,
                  liveUrl: latest.liveUrl,
                }
              : undefined
          }
        />
      ) : (
        <p className="text-sm font-semibold">
          {view.inFlight
            ? "A review is running. You can submit again when it is done."
            : (view.unavailableReason ?? "Submitting is not available right now.")}
        </p>
      )}
    </section>
  );
}
