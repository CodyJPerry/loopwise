import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Breadcrumbs, topicCrumbs } from "@/components/breadcrumbs";
import { LiveRefresh } from "@/components/live-refresh";
import { LockedNotice, isLockedError } from "@/components/module/locked-notice";
import { QuizRunner } from "@/components/quiz/quiz-runner";
import { challengeRules } from "@/lib/challenge-rules";
import { ServiceError } from "@/server/errors";
import { richLearnerItems, topicCodeLang } from "@/server/highlight";
import { getPracticeSet, type PracticeSetView } from "@/server/services/practice-sets";
import { getTopicStatus } from "@/server/services/status";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

type PracticePageProps = { params: Promise<{ id: string; moduleId: string; setId: string }> };

type Loaded = { kind: "set"; view: PracticeSetView } | { kind: "locked"; message: string };

const REASON_LABEL = {
  targeted: "Targeted practice",
  prescription: "Prescribed practice",
  refresher: "Refresher practice",
  review: "Review questions",
} as const;

/** Learner views only: getPracticeSet strips answers, rubrics and correct flags. */
async function loadSet(topicId: string, moduleId: string, setId: string): Promise<Loaded | null> {
  try {
    const view = await getPracticeSet(setId);
    if (view.set.topicId !== topicId || view.set.moduleId !== moduleId) return null;
    return { kind: "set", view };
  } catch (error) {
    if (error instanceof ServiceError && error.code === "not_found") return null;
    if (isLockedError(error)) return { kind: "locked", message: error.message };
    throw error;
  }
}

export async function generateMetadata(props: PracticePageProps): Promise<Metadata> {
  const { id, moduleId, setId } = await props.params;
  const loaded = await loadSet(id, moduleId, setId);
  if (loaded?.kind !== "set") return { title: "Practice" };
  return { title: `${REASON_LABEL[loaded.view.set.reason]}: ${loaded.view.set.moduleTitle}` };
}

export default async function PracticeSetPage(props: PracticePageProps) {
  const { id, moduleId, setId } = await props.params;
  const [topic, loaded] = await Promise.all([getTopic(id), loadSet(id, moduleId, setId)]);
  if (!topic || !loaded) notFound();
  const moduleHref = `/topics/${topic.id}/modules/${moduleId}`;
  if (loaded.kind === "locked") {
    return (
      <LockedNotice
        message={loaded.message}
        moduleHref={moduleHref}
        crumbs={[...topicCrumbs(topic), { label: "Locked module" }]}
      />
    );
  }

  const { set, items } = loaded.view;
  const status = set.status === "generating" ? await getTopicStatus(topic.id) : null;

  return (
    <div className="space-y-12">
      {status ? <LiveRefresh initial={status} /> : null}
      <Breadcrumbs
        items={[
          ...topicCrumbs(topic),
          { label: `Module ${set.modulePosition}`, href: moduleHref },
          { label: set.reason === "prescription" ? "Prescribed practice" : "Practice" },
        ]}
      />

      <header className="reveal relative space-y-3">
        <span className="marginalia top-1" aria-hidden>
          M{set.modulePosition}
        </span>
        <p className="font-mono text-xs tracking-wide text-margin uppercase">
          {REASON_LABEL[set.reason]}
        </p>
        <h1 className="font-display text-4xl leading-[1.08] tracking-[-0.025em] text-balance">
          {set.concepts.map((c) => c.name).join(", ")}
        </h1>
        <p className="max-w-prose border-l-2 border-margin/50 pl-4 text-lg text-muted-foreground italic">
          {set.reason === "prescription"
            ? "Prescribed after a Not Yet: write a fresh answer on each concept before the retake."
            : "Fresh questions on the concepts that are not ready yet. Explain them in your own words."}
        </p>
      </header>

      {set.status === "ready" && items.length > 0 ? (
        <QuizRunner
          rules={challengeRules()}
          topicId={topic.id}
          moduleId={moduleId}
          items={richLearnerItems(items, { fallbackLang: topicCodeLang(topic) })}
          exit={{ href: `${moduleHref}#section-2`, label: "Back to the module" }}
        />
      ) : set.status === "generating" ? (
        <div
          role="status"
          className="space-y-2 rounded-md border border-border bg-card/60 px-5 py-6"
        >
          <p className="flex items-center gap-3 font-display text-xl italic">
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-status-busy" />
            Writing fresh questions...
          </p>
          <p className="text-muted-foreground">
            About a minute. This page updates itself when they are ready.
          </p>
        </div>
      ) : (
        <div role="alert" className="space-y-3">
          <p className="text-lg text-destructive italic">
            {set.error ?? "This practice set has no questions."}
          </p>
          <Link
            href={`${moduleHref}#section-2`}
            className="underline decoration-margin underline-offset-4"
          >
            Back to the module to ask for another set
          </Link>
        </div>
      )}
    </div>
  );
}
