import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Clock } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { buildLegend, CitationChip } from "@/components/concepts/citation-chip";
import { InlineMarkdown, inlinePlainText, LessonBody } from "@/components/lesson/lesson-body";
import { lessonHref } from "@/components/lesson/lessons-section";
import { MarkRead } from "@/components/lesson/mark-read";
import { renderLessonMarkdown } from "@/components/lesson/render";
import { topicTrail } from "@/components/topic/topic-trail";
import { ServiceError } from "@/server/errors";
import { topicCodeLang } from "@/server/highlight";
import { getLesson, type LessonView } from "@/server/services/lessons";
import { getTopicIdForModule } from "@/server/services/module-progress";
import { getModuleProgress } from "@/server/services/assessments";
import { listSources } from "@/server/services/sources";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

type LessonPageProps = { params: Promise<{ id: string; moduleId: string; position: string }> };

const BEYOND_SOURCE_NOTE = "Written from general knowledge, not from your sources.";

/** The lesson, or null when the route does not name one. Locked modules go back to the module. */
async function loadLesson(
  topicId: string,
  moduleId: string,
  rawPosition: string,
): Promise<LessonView | null> {
  const position = Number(rawPosition);
  if (!Number.isInteger(position) || position < 1) return null;
  try {
    if ((await getTopicIdForModule(moduleId)) !== topicId) return null;
    return await getLesson(moduleId, position);
  } catch (error) {
    if (error instanceof ServiceError && error.code === "not_found") return null;
    if (error instanceof ServiceError && error.code === "conflict") {
      redirect(`/topics/${topicId}/modules/${moduleId}`);
    }
    throw error;
  }
}

export async function generateMetadata(props: LessonPageProps): Promise<Metadata> {
  const { id, moduleId, position } = await props.params;
  const lesson = await loadLesson(id, moduleId, position).catch(() => null);
  return { title: lesson ? inlinePlainText(lesson.title) : "Lesson not found" };
}

function BeyondSource({ id }: { id: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
      <span
        title={BEYOND_SOURCE_NOTE}
        aria-describedby={id}
        className="inline-flex h-6 items-center rounded-full border border-dashed border-locked px-2.5 font-semibold text-ink-muted"
      >
        Beyond the source
      </span>
      <span id={id} className="text-ink-muted">
        {BEYOND_SOURCE_NOTE}
      </span>
    </p>
  );
}

export default async function LessonPage(props: LessonPageProps) {
  const { id, moduleId, position } = await props.params;
  const [topic, lesson] = await Promise.all([getTopic(id), loadLesson(id, moduleId, position)]);
  if (!topic || !lesson) notFound();

  const [trail, progress, sources] = await Promise.all([
    topicTrail(topic),
    getModuleProgress(moduleId),
    listSources(topic.id),
  ]);
  const cited = new Set(lesson.sections.flatMap((s) => s.citations.map((c) => c.sourceId)));
  const legend = buildLegend(sources, cited);
  const lang = topicCodeLang(topic);
  const moduleHref = `/topics/${topic.id}/modules/${moduleId}`;
  const { module } = progress;

  return (
    <article className="mx-auto max-w-[68ch] space-y-10 pb-6">
      <header className="reveal space-y-4">
        <Breadcrumbs
          items={[
            ...trail,
            { label: `Module ${module.position}`, href: moduleHref },
            { label: `Lesson ${lesson.position} of ${lesson.count}` },
          ]}
        />
        <div className="space-y-3">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem] font-bold text-primary">
            <span>
              Lesson {lesson.position} of {lesson.count}
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-ink-muted">
              <Clock aria-hidden className="size-3.5" />
              {lesson.minutes} min read
            </span>
            {lesson.read ? (
              <span className="inline-flex items-center gap-1 font-semibold text-teal-ink">
                <Check aria-hidden className="size-3.5" />
                Read
              </span>
            ) : null}
          </p>
          <h1 className="text-[2.25rem] leading-[1.08] font-extrabold tracking-[-0.035em] text-balance sm:text-[2.75rem]">
            <InlineMarkdown text={lesson.title} />
          </h1>
          <p className="text-sm text-muted-foreground">
            Part of{" "}
            <Link href={moduleHref} className="font-semibold text-primary hover:underline">
              {module.title}
            </Link>
          </p>
        </div>

        <section
          aria-labelledby="objectives-heading"
          className="rounded-xl border border-border bg-card px-5 py-4 shadow-[0_1px_2px_rgb(23_32_30/0.04)]"
        >
          <h2 id="objectives-heading" className="text-[0.9375rem] font-bold">
            In this lesson
          </h2>
          <ul className="mt-2.5 space-y-1.5">
            {lesson.objectives.map((objective) => (
              <li key={objective} className="flex gap-2.5 text-[0.9375rem] leading-snug">
                <span
                  aria-hidden
                  className="mt-[0.45rem] size-1.5 shrink-0 rounded-full bg-primary"
                />
                <span>
                  <InlineMarkdown text={objective} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      </header>

      {lesson.sections.map((section, i) => {
        const headingId = `section-${i + 1}`;
        return (
          <section
            key={headingId}
            aria-labelledby={headingId}
            className="reveal space-y-4"
            style={{ "--i": i + 1 } as React.CSSProperties}
          >
            <div className="space-y-2">
              <h2
                id={headingId}
                className="scroll-mt-24 text-[1.5rem] leading-tight font-extrabold tracking-[-0.02em] text-balance"
              >
                <InlineMarkdown text={section.heading} />
              </h2>
              {section.beyondSource ? <BeyondSource id={`${headingId}-beyond`} /> : null}
            </div>
            <LessonBody value={renderLessonMarkdown(section.markdown, lang)} />
            {section.citations.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <span className="text-xs font-semibold text-ink-muted">From your sources</span>
                <ul aria-label="Sources for this section" className="flex flex-wrap gap-1.5">
                  {section.citations.map((citation) => (
                    <li key={citation.chunkId}>
                      <CitationChip citation={citation} legend={legend} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        );
      })}

      <section
        aria-labelledby="clear-on-heading"
        className="space-y-3 rounded-2xl bg-ink-panel p-5 text-ink-panel-foreground sm:p-6"
      >
        <h2 id="clear-on-heading" className="text-[1.0625rem] font-bold">
          Be sure you&apos;re clear on
        </h2>
        {/* Inline code and strong default to light-surface colours; recolour them for the dark panel. */}
        <ul className="space-y-2 [&_code]:bg-white/12 [&_code]:text-ink-panel-foreground [&_strong]:text-ink-panel-foreground">
          {lesson.clearOn.map((point) => (
            <li key={point} className="flex gap-2.5 text-[0.9375rem] leading-relaxed">
              <Check aria-hidden className="mt-1 size-4 shrink-0 text-ink-panel-link" />
              <span>
                <InlineMarkdown text={point} />
              </span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-ink-panel-muted">
          If one of these is not clear yet, re-read its section before moving on.
        </p>
      </section>

      <div className="space-y-6 border-t border-border pt-6">
        <MarkRead
          lessonId={lesson.id}
          moduleId={moduleId}
          read={lesson.read}
          nextPosition={lesson.next?.position ?? null}
        />
        <nav aria-label="Lessons in this module" className="grid gap-3 sm:grid-cols-2">
          {lesson.prev ? (
            <Link
              href={lessonHref(topic.id, moduleId, lesson.prev.position)}
              className="group rounded-xl border border-border px-4 py-3 transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="flex items-center gap-1 text-xs font-semibold text-ink-muted">
                <ArrowLeft aria-hidden className="size-3.5" />
                Previous, lesson {lesson.prev.position}
              </span>
              <span className="mt-0.5 block font-semibold group-hover:text-primary">
                <InlineMarkdown text={lesson.prev.title} links={false} />
              </span>
            </Link>
          ) : (
            <Link
              href={`${moduleHref}#lessons`}
              className="group rounded-xl border border-border px-4 py-3 transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="flex items-center gap-1 text-xs font-semibold text-ink-muted">
                <ArrowLeft aria-hidden className="size-3.5" />
                Back to the module
              </span>
              <span className="mt-0.5 block font-semibold group-hover:text-primary">
                {module.title}
              </span>
            </Link>
          )}
          {lesson.next ? (
            <Link
              href={lessonHref(topic.id, moduleId, lesson.next.position)}
              className="group rounded-xl border border-border px-4 py-3 text-right transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:col-start-2"
            >
              <span className="flex items-center justify-end gap-1 text-xs font-semibold text-ink-muted">
                Next, lesson {lesson.next.position}
                <ArrowRight aria-hidden className="size-3.5" />
              </span>
              <span className="mt-0.5 block font-semibold group-hover:text-primary">
                <InlineMarkdown text={lesson.next.title} links={false} />
              </span>
            </Link>
          ) : null}
        </nav>
      </div>
    </article>
  );
}
