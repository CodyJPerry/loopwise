import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Breadcrumbs, topicCrumbs } from "@/components/breadcrumbs";
import { buildLegend } from "@/components/concepts/citation-chip";
import { ModuleNeighbours, NextStepLine } from "@/components/module/module-wayfinding";
import { nextStepFor } from "@/components/topic/next-step-data";
import { LiveRefresh } from "@/components/live-refresh";
import { AssessmentSection } from "@/components/module/assessment-section";
import { ModuleStateBadge } from "@/components/module/module-state";
import { MorePractice } from "@/components/module/more-practice";
import { PracticeSetList } from "@/components/module/practice-sets";
import { ReadinessChecklist } from "@/components/module/readiness-checklist";
import { RefresherBlock } from "@/components/module/refresher";
import { StudyGuide } from "@/components/module/study-guide";
import { StudyGuideRequest } from "@/components/module/study-guide-request";
import { Placeholder, Section, SectionError, settled } from "@/components/notebook-section";
import { StartQuiz } from "@/components/path/start-quiz";
import { HashTarget } from "@/components/reader/hash-target";
import { getConfig } from "@/config";
import { topicCodeLang } from "@/server/highlight";
import { ServiceError } from "@/server/errors";
import {
  getAssessment,
  getModuleProgress,
  type ModuleProgress,
} from "@/server/services/assessments";
import { getLearningPath } from "@/server/services/generation";
import { listPracticeSets } from "@/server/services/practice-sets";
import { listSources } from "@/server/services/sources";
import { getTopicStatus } from "@/server/services/status";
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

function ModuleHeader({ progress, topicTitle }: { progress: ModuleProgress; topicTitle: string }) {
  const { module } = progress;
  return (
    <>
      <Breadcrumbs
        items={[
          ...topicCrumbs({ id: module.topicId, title: topicTitle }),
          { label: `Module ${module.position}` },
        ]}
      />
      <header className="reveal relative space-y-3">
        <span className="marginalia top-1" aria-hidden>
          M{module.position}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-mono text-xs tracking-wide text-margin uppercase">
            Module {module.position}
          </p>
          <ModuleStateBadge state={progress.state} />
        </div>
        <h1 className="font-display text-4xl leading-[1.08] tracking-[-0.025em] text-balance sm:text-5xl">
          {module.title}
        </h1>
        <p className="max-w-prose border-l-2 border-margin/50 pl-4 text-lg text-muted-foreground italic">
          {module.goal}
        </p>
      </header>
    </>
  );
}

/** Locked: only what the module covers and what opens it. Nothing to practise or read yet. */
function LockedModule({ progress }: { progress: ModuleProgress }) {
  return (
    <div className="reveal space-y-8">
      <div className="rounded-md border border-border bg-card/60 px-5 py-5">
        <p className="font-display text-xl">This module is locked.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 marker:text-margin">
          {progress.reasons.map((reason) => (
            <li key={reason}>{reason}.</li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted-foreground">
          Modules open one at a time, so each one builds on ideas you have already shown you
          understand.
        </p>
      </div>
      <div>
        <p className="mb-2 font-mono text-xs tracking-wide text-muted-foreground uppercase">
          What it covers
        </p>
        <ul className="space-y-1">
          {progress.concepts.map((c) => (
            <li key={c.conceptId} className="font-display text-lg text-muted-foreground">
              {c.name}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default async function ModulePage(props: ModulePageProps) {
  const { id, moduleId } = await props.params;
  const [topic, progress] = await Promise.all([getTopic(id), loadProgress(id, moduleId)]);
  if (!topic || !progress) notFound();

  if (progress.state === "locked") {
    const lockedPath = await settled(getLearningPath(topic.id), "learning path");
    return (
      <div className="space-y-12">
        <ModuleHeader progress={progress} topicTitle={topic.title} />
        <LockedModule progress={progress} />
        <ModuleNeighbours path={lockedPath} moduleId={moduleId} />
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
  const position = path?.modules.findIndex((m) => m.id === moduleId) ?? -1;
  const nextModule = position >= 0 ? path?.modules[position + 1] : undefined;
  const rules = getConfig().mastery;
  const initialQuiz = path?.modules.find((m) => m.id === moduleId);
  const notReady = progress.concepts.filter((c) => !c.evaluation.mastered);
  const legend = buildLegend(sources, new Set(sources.map((s) => s.id)));
  const targetedBusy = progress.practiceSets.some((s) => s.status === "generating");

  return (
    <div className="space-y-16">
      <LiveRefresh initial={status} />
      <HashTarget />
      <div className="space-y-6">
        <ModuleHeader progress={progress} topicTitle={topic.title} />
        <NextStepLine
          step={step}
          mastered={progress.state === "mastered"}
          next={nextModule}
          topicId={topic.id}
          needsWork={refresher?.concepts.length ?? 0}
        />
      </div>

      {refresher && refresher.concepts.length > 0 ? (
        <RefresherBlock refresher={refresher} topicId={topic.id} clearAt={rules.scoreThreshold} />
      ) : null}

      <Section number={1} title="Study guide">
        {guideState === null ? (
          <SectionError what="study guide" />
        ) : guideState.status === "ready" && guideState.guide ? (
          <StudyGuide guide={guideState.guide} legend={legend} lang={topicCodeLang(topic)} />
        ) : (
          <StudyGuideRequest
            topicId={topic.id}
            moduleId={moduleId}
            status={guideState.status === "ready" ? "generating" : guideState.status}
            error={guideState.error}
          />
        )}
      </Section>

      <Section
        number={2}
        title="Practice"
        aside={
          <span className="font-mono text-xs tracking-wide text-muted-foreground">
            {progress.concepts.length - notReady.length} of {progress.concepts.length} concepts
            ready
          </span>
        }
      >
        <div className="space-y-10">
          <div className="space-y-3">
            <p className="max-w-prose text-muted-foreground">
              Practise from memory. A concept is ready when its score reaches{" "}
              {rules.scoreThreshold.toFixed(2)}
              {rules.requireWritten ? ", you have written at least one answer" : ""}, and you have
              answered on {rules.minDays} different days.
            </p>
            {initialQuiz ? (
              <div className="flex flex-wrap items-center gap-3">
                <StartQuiz
                  topicId={topic.id}
                  moduleId={moduleId}
                  quizStatus={initialQuiz.quizStatus}
                  itemCount={initialQuiz.itemCount}
                />
                <span className="text-sm text-muted-foreground">The module&apos;s first quiz</span>
              </div>
            ) : null}
          </div>

          {sets === null ? (
            <SectionError what="practice sets" />
          ) : (
            <PracticeSetList topicId={topic.id} moduleId={moduleId} sets={sets} />
          )}

          <div className="space-y-4">
            <h3 className="font-mono text-xs tracking-wide text-muted-foreground uppercase">
              Ready for the assessment?
            </h3>
            {progress.concepts.length === 0 ? (
              <Placeholder>This module has no concepts.</Placeholder>
            ) : (
              <ReadinessChecklist concepts={progress.concepts} rules={rules} />
            )}
            {notReady.length > 0 ? (
              <MorePractice
                topicId={topic.id}
                moduleId={moduleId}
                conceptIds={notReady.map((c) => c.conceptId)}
                conceptNames={notReady.map((c) => c.name)}
                busy={targetedBusy}
              />
            ) : null}
          </div>
        </div>
      </Section>

      <Section number={3} title="Assessment">
        <AssessmentSection progress={progress} notYet={notYet} />
      </Section>
      <ModuleNeighbours path={path} moduleId={moduleId} />
    </div>
  );
}
