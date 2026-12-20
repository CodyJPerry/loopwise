import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { buildLegend } from "@/components/concepts/citation-chip";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ConceptMapDisclosure } from "@/components/concepts/concept-map-disclosure";
import { GeneratePanel } from "@/components/generation/generate-panel";
import { LiveRefresh } from "@/components/live-refresh";
import { Placeholder, Section, SectionError, settled } from "@/components/notebook-section";
import { HashTarget } from "@/components/reader/hash-target";
import { MasteryHeatmap } from "@/components/mastery/heatmap";
import { MasteryList } from "@/components/mastery/mastery-list";
import { LearningPath } from "@/components/path/learning-path";
import { SourceList } from "@/components/sources/source-list";
import { SourcesPanel } from "@/components/sources/sources-panel";
import { nextStepFor } from "@/components/topic/next-step-data";
import { WhereYouAre, type WhereState } from "@/components/topic/where-you-are";
import { TopicHeader } from "@/components/topics/topic-header";
import { getConfig } from "@/config";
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
  };
}

export default async function TopicPage(props: TopicPageProps) {
  const { id } = await props.params;
  const topic = await getTopic(id);
  if (!topic) notFound();

  const now = new Date();
  const clock = () => now;
  const [sources, status, map, path, mastery, heatmap, queue] = await Promise.all([
    listSources(topic.id),
    getTopicStatus(topic.id),
    settled(getConceptMap(topic.id), "concept map"),
    settled(getLearningPath(topic.id), "learning path"),
    settled(getTopicMastery(topic.id), "mastery"),
    settled(getTopicHeatmap(topic.id, clock), "mastery heatmap"),
    settled(getReviewQueue({ topicId: topic.id, clock }), "review queue"),
  ]);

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
  // Before there is a path the panel already carries the source form; don't show it twice.
  const sourcesInPanel = sources.length === 0;

  return (
    <div className="space-y-14">
      <LiveRefresh initial={status} />
      <HashTarget />
      <Breadcrumbs items={[{ label: "All topics", href: "/" }, { label: topic.title }]} />

      <div className="space-y-8">
        <TopicHeader topic={topic} />
        {where ? (
          <WhereYouAre
            state={where}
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
      </div>

      <Section
        number={1}
        anchor="path"
        title="Learning path"
        aside={
          hasPath ? (
            <span className="font-mono text-xs tracking-wide text-muted-foreground">
              {path!.modules.filter((m) => m.state === "mastered").length} of {path!.modules.length}{" "}
              mastered
            </span>
          ) : null
        }
      >
        {path === null ? (
          <SectionError what="learning path" />
        ) : hasPath ? (
          <LearningPath path={path} currentId={currentId} />
        ) : (
          <Placeholder>
            {topic.generationStatus === "pathing"
              ? "Arranging the concepts into modules..."
              : "Modules ordered from foundations to advanced appear here. Each one opens when you pass the one before it."}
          </Placeholder>
        )}
      </Section>

      <Section number={2} anchor="concepts" title="Concept map">
        <div className="space-y-6">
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
              The key ideas, their prerequisites and the usual misconceptions will be mapped here,
              each one cited back to your sources.
            </Placeholder>
          )}
        </div>
      </Section>

      <Section number={3} anchor="mastery" title="Mastery">
        {mastery === null ? (
          <SectionError what="mastery list" />
        ) : mastery.length === 0 ? (
          <Placeholder>
            Every answered question moves a score per concept. The weakest ones will be listed
            first.
          </Placeholder>
        ) : (
          <div className="space-y-10">
            {heatmap ? (
              <MasteryHeatmap modules={heatmap} now={now} timeZone={getConfig().timezone} />
            ) : (
              <SectionError what="mastery heatmap" />
            )}
            <MasteryList mastery={mastery} />
          </div>
        )}
      </Section>

      <Section
        number={4}
        anchor="sources"
        title="Sources"
        aside={
          <span className="font-mono text-xs tracking-wide text-muted-foreground">
            {sources.length} {sources.length === 1 ? "source" : "sources"}
          </span>
        }
      >
        <div className="space-y-8">
          {sourcesInPanel ? null : <SourcesPanel topicId={topic.id} />}
          <SourceList sources={sources} />
        </div>
      </Section>
    </div>
  );
}
