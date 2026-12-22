import { displayAnchor } from "@/lib/anchor-label";
import { ThemeWord } from "@/components/theme-word";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Breadcrumbs, type Crumb } from "@/components/breadcrumbs";
import { topicTrail } from "@/components/topic/topic-trail";
import { LockedCard } from "@/components/coach/locked-card";
import { buildLegend } from "@/components/concepts/citation-chip";
import { ModuleNeighbours, NextStepLine } from "@/components/module/module-wayfinding";
import { nextStepFor } from "@/components/topic/next-step-data";
import { LiveRefresh } from "@/components/live-refresh";
import { LessonsSection } from "@/components/lesson/lessons-section";
import { AssessmentSection } from "@/components/module/assessment-section";
import { ModuleStateBadge } from "@/components/module/module-state";
import { MorePractice } from "@/components/module/more-practice";
import { PracticeSetList } from "@/components/module/practice-sets";
import { ReadinessChecklist } from "@/components/module/readiness-checklist";
import { RefresherBlock } from "@/components/module/refresher";
import { StudyGuide, StudyGuideSummary } from "@/components/module/study-guide";
import { StudyGuideRequest } from "@/components/module/study-guide-request";
import { Placeholder, Section, SectionError } from "@/components/page-section";
import { StartQuiz } from "@/components/path/start-quiz";
import { HashTarget } from "@/components/reader/hash-target";
import { getConfig } from "@/config";
import { settled } from "@/lib/settled";
import { plural } from "@/lib/format";
import { topicCodeLang } from "@/server/highlight";
import { ServiceError } from "@/server/errors";
import {
  getAssessment,
  getModuleProgress,
  type AssessmentView,
  type ModuleProgress,
} from "@/server/services/assessments";
import { getLearningPath } from "@/server/services/generation";
import { listPracticeSets } from "@/server/services/practice-sets";
import { listSources } from "@/server/services/sources";
import { getTopicStatus } from "@/server/services/status";
import { getLessons } from "@/server/services/lessons";
import { getModuleRefresher } from "@/server/services/review";
import { getStudyGuide } from "@/server/services/study-guides";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

type ModulePageProps = { params: Promise<{ id: string; moduleId: string }> };

async function loadProgress(topicId: string, moduleId: string): Promise<ModuleProgress | null> {
  try {
    const progress = await getModuleProgress(moduleId);
    return progress.module.topicId === topicId ? progress : null;
  } catch (error) {
    if (error instanceof ServiceError && error.code === "not_found") return null;
    throw error;
  }
}

export async function generateMetadata(props: ModulePageProps): Promise<Metadata> {
  const { id, moduleId } = await props.params;
  const progress = await loadProgress(id, moduleId);
  return { title: progress ? progress.module.title : "Module not found" };
}

function ModuleHeader({
  progress,
  trail,
  total,
}: {
  progress: ModuleProgress;
  /** The topic's trail ("Topics / Closures" or "Programs / JavaScript / Course 2"). */
  trail: Crumb[];
  /** Modules in the path, for "Module 1 of 7"; null when the path did not load. */
  total: number | null;
}) {
  const { module } = progress;
  return (
    <header className="reveal space-y-3">
      <Breadcrumbs
        items={[
          ...trail,
          { label: total ? `Module ${module.position} of ${total}` : `Module ${module.position}` },
        ]}
      />
      <h1 className="text-[2.25rem] leading-[1.05] font-extrabold tracking-[-0.035em] text-balance sm:text-[2.75rem]">
        {module.title}
      </h1>
      <div className="flex flex-wrap items-center gap-3">
        <ModuleStateBadge state={progress.state} />
        <p className="max-w-prose text-base text-muted-foreground">{module.goal}</p>
      </div>
    </header>
  );
}

/** A section closed by the reading gate: the gate's reason and the way to the Lessons list. */
function ReadingLocked({ gate, title }: { gate: { reasons: string[] }; title: string }) {
  return (
    <LockedCard
      title={title}
      reason={
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span>{gate.reasons[0] ?? "Read the lessons first."}</span>
          <a href="#lessons" className="font-semibold text-primary hover:underline">
            Go to the lessons
          </a>
        </span>
      }
    />
  );
}

/** Locked: only what the module covers and what opens it. Nothing to practise or read yet. */
function LockedModule({ progress }: { progress: ModuleProgress }) {
  return (
    <div className="reveal space-y-6">
      <LockedCard
        title="This module is locked"
        reason={
          <div className="space-y-2">
            <ul className="list-disc space-y-0.5 pl-5 marker:text-locked">
              {progress.reasons.map((reason) => (
                <li key={reason}>{reason}.</li>
              ))}
            </ul>
            <p>
              Modules open one at a time, so each one builds on ideas you have already shown you
              understand.
            </p>
          </div>
        }
      />
      <Section title="What it covers" anchor="covers">
        <ul className="flex flex-wrap gap-1.5">
          {progress.concepts.map((c) => (
            <li
              key={c.conceptId}
              className="rounded-full border border-border px-3 py-1 text-sm font-medium text-muted-foreground"
            >
              {c.name}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

/**
 * The dark side card: what the last Not Yet asked you to explain again, and the passage to
 * re-read first. Only shown while a retake is pending.
 */
function LastNotYet({ notYet }: { notYet: AssessmentView | null }) {
  const weak = notYet?.outcome?.prescription?.weakConcepts[0];
  if (!weak) return null;
  const reread = weak.reread[0];
  return (
    <section
      aria-labelledby="last-not-yet"
      className="space-y-2.5 rounded-2xl bg-ink-panel p-[1.375rem] text-ink-panel-foreground"
    >
      <h2 id="last-not-yet" className="text-[0.8125rem] font-medium text-ink-panel-muted">
        From your last Not Yet: {weak.name}
      </h2>
      <p className="text-sm leading-relaxed">{weak.explainPrompt}</p>
      {reread ? (
        <Link
          href={`/sources/${reread.sourceId}#chunk-${reread.position}`}
          className="inline-block text-sm font-semibold text-ink-panel-link hover:underline"
        >
          Re-read {displayAnchor(reread.label)}
        </Link>
      ) : null}
    </section>
  );
}

export default async function ModulePage(props: ModulePageProps) {
  const { id, moduleId } = await props.params;
  const [topic, progress] = await Promise.all([getTopic(id), loadProgress(id, moduleId)]);
  if (!topic || !progress) notFound();
  const trail = await topicTrail(topic);

  if (progress.state === "locked") {
    const lockedPath = await settled(getLearningPath(topic.id), "learning path");
    return (
      <div className="space-y-8">
        <ModuleHeader
          progress={progress}
          trail={trail}
          total={lockedPath?.modules.length ?? null}
        />
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_21.25rem] lg:gap-12">
          <LockedModule progress={progress} />
          <aside aria-label="Other modules" className="min-w-0">
            <ModuleNeighbours path={lockedPath} moduleId={moduleId} />
          </aside>
        </div>
      </div>
    );
  }

  const [status, guideState, sets, sources, path, notYet, step, refresher] = await Promise.all([
    getTopicStatus(topic.id),
    settled(getStudyGuide(moduleId), "study guide"),
    settled(listPracticeSets(moduleId), "practice sets"),
    listSources(topic.id),
    settled(getLearningPath(topic.id), "learning path"),
    progress.retake
      ? settled(getAssessment(progress.retake.assessmentId), "prescription")
      : Promise.resolve(null),
    progress.state === "mastered" ? Promise.resolve(null) : nextStepFor(progress),
    settled(getModuleRefresher(moduleId), "refresher"),
  ]);
  // Kept out of the Promise.all above so this section stays a self-contained insertion.
  const lessonsState = await settled(getLessons(moduleId), "lessons");
  // The reading gate: while lessons are unread the quiz, practice and assessment refuse to start,
  // so their sections say why instead of offering buttons that would fail. Mastered modules are
  // exempt (the service reports the gate open). If the lessons read failed, nothing is gated here;
  // the services still refuse on their own.
  const readingGate = lessonsState && !lessonsState.gate.open ? lessonsState.gate : null;
  const position = path?.modules.findIndex((m) => m.id === moduleId) ?? -1;
  const nextModule = position >= 0 ? path?.modules[position + 1] : undefined;
  const rules = getConfig().mastery;
  const initialQuiz = path?.modules.find((m) => m.id === moduleId);
  const notReady = progress.concepts.filter((c) => !c.evaluation.mastered);
  const readyCount = progress.concepts.length - notReady.length;
  const legend = buildLegend(sources, new Set(sources.map((s) => s.id)));
  const targetedBusy = progress.practiceSets.some((s) => s.status === "generating");
  const lang = topicCodeLang(topic);
  const moduleHref = `/topics/${topic.id}/modules/${moduleId}`;
  // "Start with the study guide" points at this page; on this page, jump to the guide itself.
  // A read step with no lesson to open points at the Lessons list instead.
  const pageStep =
    step && step.href === moduleHref
      ? { ...step, href: `${moduleHref}#${step.kind === "read" ? "lessons" : "study-guide"}` }
      : step;
  const guide = guideState?.status === "ready" ? guideState.guide : null;

  return (
    <div className="space-y-8">
      <LiveRefresh initial={status} />
      <HashTarget />
      <ModuleHeader progress={progress} trail={trail} total={path?.modules.length ?? null} />

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_21.25rem] lg:gap-12">
        <div className="min-w-0 space-y-6">
          <LessonsSection state={lessonsState} topicId={topic.id} moduleId={moduleId} />

          {refresher && refresher.concepts.length > 0 ? (
            <RefresherBlock
              refresher={refresher}
              topicId={topic.id}
              clearAt={rules.scoreThreshold}
            />
          ) : null}

          <Section
            number={1}
            anchor="readiness"
            title="Ready for the assessment?"
            aside={`${readyCount} of ${plural(progress.concepts.length, "concept")} ready`}
          >
            {progress.concepts.length === 0 ? (
              <Placeholder>This module has no concepts.</Placeholder>
            ) : (
              <div className="space-y-5">
                <ReadinessChecklist concepts={progress.concepts} rules={rules} />
                <p className="text-xs text-muted-foreground">
                  The <ThemeWord light="dark" dark="light" /> tick is{" "}
                  {rules.scoreThreshold.toFixed(2)}. Each concept also needs
                  {rules.requireWritten ? " a written answer and" : ""} answers on{" "}
                  {plural(rules.minDays, "separate day")}.
                </p>
              </div>
            )}
          </Section>

          <NextStepLine
            step={pageStep}
            mastered={progress.state === "mastered"}
            next={nextModule}
            topicId={topic.id}
            needsWork={refresher?.concepts.length ?? 0}
          >
            {notReady.length > 0 && !readingGate ? (
              <MorePractice
                topicId={topic.id}
                moduleId={moduleId}
                conceptIds={notReady.map((c) => c.conceptId)}
                conceptNames={notReady.map((c) => c.name)}
                busy={targetedBusy}
              />
            ) : null}
          </NextStepLine>

          <Section plain number={2} anchor="section-2" title="Practice">
            {readingGate ? (
              <ReadingLocked
                gate={readingGate}
                title="The quiz and practice open once the lessons are read"
              />
            ) : (
              <div className="space-y-4">
                <p className="max-w-prose text-sm text-muted-foreground">
                  Practise from memory. A concept is ready when its score reaches{" "}
                  {rules.scoreThreshold.toFixed(2)}
                  {rules.requireWritten ? ", you have written at least one answer" : ""}, and you
                  have answered on {rules.minDays} different days.
                </p>
                {initialQuiz ? (
                  <div className="flex flex-wrap items-center gap-3 rounded-[0.875rem] border border-border bg-card px-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.9375rem] font-semibold">First quiz</span>
                      <span className="block text-[0.8125rem] text-muted-foreground">
                        The module&apos;s opening questions
                      </span>
                    </span>
                    <StartQuiz
                      topicId={topic.id}
                      moduleId={moduleId}
                      quizStatus={initialQuiz.quizStatus}
                      itemCount={initialQuiz.itemCount}
                    />
                  </div>
                ) : null}
                {sets === null ? (
                  <SectionError what="practice sets" />
                ) : (
                  <PracticeSetList topicId={topic.id} moduleId={moduleId} sets={sets} />
                )}
              </div>
            )}
          </Section>

          <Section plain number={3} anchor="section-3" title="Assessment">
            {readingGate ? (
              <ReadingLocked
                gate={readingGate}
                title="The assessment opens once the lessons are read"
              />
            ) : (
              <AssessmentSection progress={progress} notYet={notYet} />
            )}
          </Section>

          <Section number={4} anchor="study-guide" title="Study guide">
            {guideState === null ? (
              <SectionError what="study guide" />
            ) : guide ? (
              <StudyGuide guide={guide} legend={legend} lang={lang} />
            ) : (
              <StudyGuideRequest
                topicId={topic.id}
                moduleId={moduleId}
                status={guideState.status === "ready" ? "generating" : guideState.status}
                error={guideState.error}
              />
            )}
          </Section>
        </div>

        <aside aria-label="Module notes" className="min-w-0 space-y-5">
          <Section number={5} anchor="guide-summary" title="Study guide" className="rounded-2xl">
            {guide ? (
              <StudyGuideSummary guide={guide} lang={lang} href="#study-guide" />
            ) : (
              <p className="text-sm text-muted-foreground">
                {guideState?.status === "failed"
                  ? "The guide could not be written. Retry it below."
                  : "Being written from your sources. It lists what the assessment covers and which passages to read."}
              </p>
            )}
          </Section>
          <LastNotYet notYet={notYet} />
          <ModuleNeighbours path={path} moduleId={moduleId} />
        </aside>
      </div>
    </div>
  );
}
