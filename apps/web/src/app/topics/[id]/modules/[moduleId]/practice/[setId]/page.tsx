import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { topicTrail } from "@/components/topic/topic-trail";
import { ExitBar, FOCUS_COLUMN, WaitingCard } from "@/components/quiz/focus";
import { cn } from "@/lib/utils";
import { LiveRefresh } from "@/components/live-refresh";
import { LockedNotice, isLockedError, readingGateReason } from "@/components/module/locked-notice";
import { QuizRunner } from "@/components/quiz/quiz-runner";
import { challengeRules } from "@/lib/challenge-rules";
import { ServiceError } from "@/server/errors";
import { richLearnerItems, topicCodeLang } from "@/server/highlight";
import { getPracticeSet, type PracticeSetView } from "@/server/services/practice-sets";
import { getTopicStatus } from "@/server/services/status";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

type PracticePageProps = { params: Promise<{ id: string; moduleId: string; setId: string }> };

type Loaded =
  | { kind: "set"; view: PracticeSetView }
  | { kind: "locked"; message: string }
  | { kind: "reading"; message: string };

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
    const reading = await readingGateReason(error, moduleId);
    if (reading) return { kind: "reading", message: reading };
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
  if (loaded.kind !== "set") {
    const reading = loaded.kind === "reading";
    return (
      <LockedNotice
        message={loaded.message}
        moduleHref={moduleHref}
        crumbs={[...(await topicTrail(topic)), { label: reading ? "Practice" : "Locked module" }]}
        reading={reading}
      />
    );
  }

  const { set, items } = loaded.view;
  const status = set.status === "generating" ? await getTopicStatus(topic.id) : null;

  const title = `${REASON_LABEL[set.reason]}: ${set.concepts.map((c) => c.name).join(", ")}`;
  const exit = { href: `${moduleHref}#section-2`, label: "Back to the module" };

  if (set.status === "ready" && items.length > 0) {
    return (
      <QuizRunner
        rules={challengeRules()}
        topicId={topic.id}
        moduleId={moduleId}
        items={richLearnerItems(items, { fallbackLang: topicCodeLang(topic) })}
        exit={exit}
        title={title}
        exitLabel="Exit practice"
      />
    );
  }

  return (
    <div className={cn(FOCUS_COLUMN, "space-y-6")}>
      {status ? <LiveRefresh initial={status} /> : null}
      <ExitBar exit={{ href: exit.href, label: "Exit practice" }} />
      <header className="space-y-2">
        <h1 className="text-[1.75rem] leading-tight font-extrabold tracking-[-0.03em] text-balance">
          {title}
        </h1>
        <p className="max-w-prose text-muted-foreground">
          {set.reason === "prescription"
            ? "Prescribed after a Not Yet: write a fresh answer on each concept before the retake."
            : "Fresh questions on the concepts that are not ready yet. Explain them in your own words."}
        </p>
      </header>
      {set.status === "generating" ? (
        <WaitingCard title="Writing fresh questions...">
          About a minute. This page updates itself when they are ready.
        </WaitingCard>
      ) : (
        <div role="alert" className="space-y-3 rounded-xl border border-border bg-card p-5">
          <p className="text-[0.9375rem]">{set.error ?? "This practice set has no questions."}</p>
          <Link href={exit.href} className="text-sm font-semibold text-primary hover:underline">
            Back to the module to ask for another set
          </Link>
        </div>
      )}
    </div>
  );
}
