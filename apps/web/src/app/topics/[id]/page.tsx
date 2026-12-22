import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { buildLegend } from "@/components/concepts/citation-chip";
import { Breadcrumbs, topicCrumbs } from "@/components/breadcrumbs";
import { ConceptMapDisclosure } from "@/components/concepts/concept-map-disclosure";
import { GeneratePanel } from "@/components/generation/generate-panel";
import { LiveRefresh } from "@/components/live-refresh";
import { Placeholder, Section, SectionError } from "@/components/page-section";
import { HashTarget } from "@/components/reader/hash-target";
import { ConceptGrid, masteredConceptCount } from "@/components/mastery/concept-grid";
import { MasteryList } from "@/components/mastery/mastery-list";
import { LearningPath } from "@/components/path/learning-path";
import { SourceList } from "@/components/sources/source-list";
import { SourcesPanel } from "@/components/sources/sources-panel";
import { LibraryPicker } from "@/components/library/library-picker";
import { nextStepFor } from "@/components/topic/next-step-data";
import { WhereYouAre, type WhereCourse, type WhereState } from "@/components/topic/where-you-are";
import { TopicHeader } from "@/components/topics/topic-header";
import { ProjectCard } from "@/components/projects/project-card";
import { getConfig } from "@/config";
import { plural } from "@/lib/format";
import { settled } from "@/lib/settled";
import { topicCodeLang } from "@/server/highlight";
import { getModuleProgress } from "@/server/services/assessments";
import {
  getConceptMap,
  getLearningPath,
  type LearningPathView,
} from "@/server/services/generation";
import { getTopicMastery } from "@/server/services/mastery";
import { getReviewQueue, getTopicHeatmap } from "@/server/services/review";
import { listSources } from "@/server/services/sources";
import { librarySourcesForTopic } from "@/server/services/library";
import {
  getCourseContextForTopic,
  getProgram,
  type CourseContext,
} from "@/server/services/programs";
import { getProjectSummaryForTopic } from "@/server/services/projects";
import { getTopicStatus } from "@/server/services/status";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

type TopicPageProps = { params: Promise<{ id: string }> };

const BUSY_SOURCE_STATUSES = new Set(["pending", "fetching", "chunking"]);

export async function generateMetadata(props: TopicPageProps): Promise<Metadata> {
  const { id } = await props.params;
  const topic = await getTopic(id);
  return { title: topic?.title ?? "Topic not found" };
}

type SetupFacts = {
  topicId: string;
  sourceCount: number;
  readySources: number;
  busySources: number;
  generationStatus: Parameters<typeof GeneratePanel>[0]["status"];
  generationError: string | null;
  hasMap: boolean;
};

/** Decides what the "Where you are" panel shows: set-up steps, the current module, or done. */
async function whereState(
  path: LearningPathView | null,
  facts: SetupFacts,
): Promise<WhereState | null> {
  const modules = path?.modules ?? [];
  if (modules.length === 0) {
    if (facts.sourceCount === 0) {
      return {
        kind: "setup",
        title: "Add your first source",
        body: "A link, an upload or pasted text. Loopwise reads it, maps the key ideas and builds a path of modules you unlock one at a time.",
        children: <SourcesPanel topicId={facts.topicId} />,
      };
    }
    const running = facts.generationStatus === "mapping" || facts.generationStatus === "pathing";
    return {
      kind: "setup",
      title: running
        ? "Building your concept map and path"
        : facts.hasMap
          ? "Arrange the map into a path"
          : "Turn your sources into a concept map",
      body: running
        ? "This takes a few minutes. The page updates itself as each stage finishes."
        : "Every concept is cited back to your sources, then ordered into modules from foundations up.",
      children: (
        <GeneratePanel
          topicId={facts.topicId}
          status={facts.generationStatus}
          error={facts.generationError}
          readySources={facts.readySources}
          busySources={facts.busySources}
          hasMap={facts.hasMap}
        />
      ),
    };
  }

  const strip = modules.map((m) => ({ id: m.id, position: m.position, state: m.state }));
  if (modules.every((m) => m.state === "mastered")) {
    return {
      kind: "mastered",
      total: modules.length,
      topicId: facts.topicId,
      firstModuleId: modules[0]!.id,
      modules: strip,
    };
  }

  const current = modules.find((m) => m.state === "open");
  const moduleHref = (id: string) => `/topics/${facts.topicId}/modules/${id}`;
  if (!current) {
    // Nothing open but not all mastered: a prerequisite slipped. Show what reopens the next one.
    const next = modules.find((m) => m.state !== "mastered")!;
    return {
      kind: "blocked",
      module: next,
      total: modules.length,
      reasons: next.reasons,
      href: moduleHref(next.id),
      modules: strip,
    };
  }

  const progress = await settled(getModuleProgress(current.id), "module progress");
  if (!progress) return null;
  return {
    kind: "module",
    module: current,
    moduleHref: moduleHref(current.id),
    total: modules.length,
    step: await nextStepFor(progress),
    modules: strip,
    readiness: {
      ready: progress.concepts.filter((c) => c.evaluation.mastered).length,
      total: progress.concepts.length,
    },
  };
}

/**
 * The course line for "Where you are". The next course is resolved only once this topic is fully
 * mastered: Start opens the program's start dialog, a started course links to its own topic.
 */
async function whereCourse(ctx: CourseContext, mastered: boolean): Promise<WhereCourse> {
  const programHref = `/programs/${ctx.programId}`;
  const base = {
    position: ctx.position,
    count: ctx.courseCount,
    programTitle: ctx.programTitle,
    programHref,
  };
  if (!mastered) return base;
  const next = ctx.next;
  if (!next) return { ...base, next: null };
  let href = programHref;
  if (next.state === "ready") {
    href = `${programHref}?start=${next.id}`;
  } else if (next.state !== "locked") {
    const program = await settled(getProgram(ctx.programId), "program");
    const topicId = program?.courses.find((c) => c.id === next.id)?.topicId;
    if (topicId) href = `/topics/${topicId}`;
  }
  return { ...base, next: { position: next.position, title: next.title, state: next.state, href } };
}

export default async function TopicPage(props: TopicPageProps) {
  const { id } = await props.params;
  const topic = await getTopic(id);
  if (!topic) notFound();

  const now = new Date();
  const clock = () => now;
  const [sources, status, map, path, mastery, heatmap, queue, library] = await Promise.all([
    listSources(topic.id),
    getTopicStatus(topic.id),
    settled(getConceptMap(topic.id), "concept map"),
    settled(getLearningPath(topic.id), "learning path"),
    settled(getTopicMastery(topic.id), "mastery"),
    settled(getTopicHeatmap(topic.id, clock), "mastery heatmap"),
    settled(getReviewQueue({ topicId: topic.id, clock }), "review queue"),
    settled(librarySourcesForTopic(topic.id), "library sources"),
  ]);
  // Not wrapped in settled: it already returns null for a topic outside any program.
  const courseCtx = await getCourseContextForTopic(topic.id).catch(() => null);

  const readySources = sources.filter((s) => s.status === "ready").length;
  const busySources = sources.filter((s) => BUSY_SOURCE_STATUSES.has(s.status)).length;
  const hasMap = (map?.concepts.length ?? 0) > 0;
  const hasPath = (path?.modules.length ?? 0) > 0;
  const citedSourceIds = new Set(map?.concepts.flatMap((c) => c.citations.map((x) => x.sourceId)));
  const legend = buildLegend(sources, citedSourceIds);
  const running = topic.generationStatus === "mapping" || topic.generationStatus === "pathing";
  const where = await whereState(path, {
    topicId: topic.id,
    sourceCount: sources.length,
    readySources,
    busySources,
    generationStatus: topic.generationStatus,
    generationError: topic.generationError,
    hasMap,
  });
  const currentId = where?.kind === "module" ? where.module.id : undefined;
  const currentProgress = where?.kind === "module" ? where.readiness : null;
  // Before there is a path the Continue card already carries the source form; don't show it twice.
  const sourcesInCard = sources.length === 0;
  const modules = path?.modules ?? [];
  const conceptCount = map?.concepts.length ?? 0;
  const masteredModules = modules.filter((m) => m.state === "mastered").length;
  const course = courseCtx ? await whereCourse(courseCtx, where?.kind === "mastered") : null;
  const crumbs = topicCrumbs(topic, courseCtx);
  // Only a course topic has a project; a failed read just leaves the card out.
  const project = courseCtx
    ? await settled(getProjectSummaryForTopic(topic.id), "course project")
    : null;

  return (
    <div className="space-y-8">
      <LiveRefresh initial={status} />
      <HashTarget />
      <div className="space-y-3">
        <Breadcrumbs items={crumbs} />
        <TopicHeader
          topic={topic}
          course={
            courseCtx
              ? {
                  position: courseCtx.position,
                  programTitle: courseCtx.programTitle,
                  completed: courseCtx.completed,
                }
              : null
          }
          summary={hasPath || hasMap ? topicSummary(sources, conceptCount, modules.length) : null}
        />
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_21.25rem] lg:gap-12">
        <div className="min-w-0 space-y-8">
          {where ? (
            <WhereYouAre
              state={where}
              topicTitle={topic.title}
              course={course}
              review={
                queue && where.kind !== "setup"
                  ? {
                      topicId: topic.id,
                      dueCount: queue.dueCount,
                      estimatedMinutes: queue.estimatedMinutes,
                    }
                  : null
              }
            />
          ) : (
            <SectionError what="current module" />
          )}

          <Section
            plain
            number={1}
            anchor="path"
            title="Path"
            aside={hasPath ? `${masteredModules} of ${modules.length} mastered` : null}
          >
            {path === null ? (
              <SectionError what="learning path" />
            ) : hasPath ? (
              <LearningPath path={path} currentId={currentId} currentReadiness={currentProgress} />
            ) : (
              <Placeholder>
                {topic.generationStatus === "pathing"
                  ? "Arranging the concepts into modules..."
                  : "Modules ordered from foundations to advanced appear here. Each one opens when you pass the one before it."}
              </Placeholder>
            )}
          </Section>

          <Section plain number={2} anchor="concepts" title="Concept map">
            <div className="space-y-5">
              {hasPath ? (
                <GeneratePanel
                  topicId={topic.id}
                  status={topic.generationStatus}
                  error={topic.generationError}
                  readySources={readySources}
                  busySources={busySources}
                  hasMap={hasMap}
                />
              ) : null}
              {map === null ? (
                <SectionError what="concept map" />
              ) : hasMap ? (
                <ConceptMapDisclosure
                  map={map}
                  legend={legend}
                  dimmed={running}
                  lang={topicCodeLang(topic)}
                />
              ) : (
                <Placeholder>
                  The key ideas, their prerequisites and the usual misconceptions will be mapped
                  here, each one cited back to your sources.
                </Placeholder>
              )}
            </div>
          </Section>

          <Section number={3} anchor="mastery" title="Concept scores" aside="Weakest first">
            {mastery === null ? (
              <SectionError what="mastery list" />
            ) : mastery.length === 0 ? (
              <Placeholder>
                Every answered question moves a score per concept. The weakest ones will be listed
                first.
              </Placeholder>
            ) : (
              <MasteryList mastery={mastery} threshold={getConfig().mastery.scoreThreshold} />
            )}
          </Section>
        </div>

        <aside aria-label="Topic overview" className="min-w-0 space-y-5">
          {project ? <ProjectCard summary={project} /> : null}
          {heatmap === null ? (
            <SectionError what="concept mastery" />
          ) : heatmap.some((m) => m.concepts.length > 0) ? (
            <Section
              number={4}
              anchor="concept-grid"
              title="Concepts"
              className="rounded-2xl"
              aside={`${masteredConceptCount(heatmap)} of ${heatmap.reduce((n, m) => n + m.concepts.length, 0)} mastered`}
            >
              <ConceptGrid modules={heatmap} now={now} timeZone={getConfig().timezone} />
            </Section>
          ) : null}

          <Section
            number={5}
            anchor="sources"
            title="Sources"
            className="rounded-2xl"
            aside={`${sources.length} ${sources.length === 1 ? "source" : "sources"}`}
          >
            <div className="space-y-4">
              <SourceList sources={sources} />
              {library ? (
                <LibraryPicker
                  topicId={topic.id}
                  suggested={library.suggested}
                  other={library.other}
                />
              ) : null}
              {sourcesInCard ? null : (
                <details className="group border-t border-border pt-3">
                  <summary className="cursor-pointer list-none text-sm font-semibold text-primary hover:text-primary-hover [&::-webkit-details-marker]:hidden">
                    <span className="group-open:hidden">Add a source</span>
                    <span className="hidden group-open:inline">Close</span>
                  </summary>
                  <div className="mt-4">
                    <SourcesPanel topicId={topic.id} />
                  </div>
                </details>
              )}
            </div>
          </Section>

          {hasMap ? (
            <a
              href="#concepts"
              className="block px-1 text-sm font-semibold text-primary hover:text-primary-hover hover:underline"
            >
              Show full concept map
            </a>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

/** "From MDN, Closures. 22 concepts in 7 modules." */
function topicSummary(
  sources: { title: string | null; url: string | null; status: string }[],
  concepts: number,
  modules: number,
): string {
  const ready = sources.filter((s) => s.status === "ready");
  const first = ready[0];
  const from = first
    ? `From ${first.title ?? first.url ?? "your source"}${ready.length > 1 ? ` and ${plural(ready.length - 1, "more source")}` : ""}. `
    : "";
  const shape =
    modules > 0
      ? `${plural(concepts, "concept")} in ${plural(modules, "module")}.`
      : `${plural(concepts, "concept")}.`;
  return from + shape;
}
