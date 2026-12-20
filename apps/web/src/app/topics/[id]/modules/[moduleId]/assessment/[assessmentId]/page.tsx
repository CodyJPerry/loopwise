import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Breadcrumbs, topicCrumbs } from "@/components/breadcrumbs";
import { AssessmentRunner, type SealedItem } from "@/components/assessment/assessment-runner";
import { OutcomeView } from "@/components/assessment/outcome-view";
import { LiveRefresh } from "@/components/live-refresh";
import { getConfig } from "@/config";
import { challengeRules } from "@/lib/challenge-rules";
import { ServiceError } from "@/server/errors";
import { richItem, richResult, topicCodeLang, type RichOptions } from "@/server/highlight";
import { getAssessment, type AssessmentView } from "@/server/services/assessments";
import { getLearningPath } from "@/server/services/generation";
import { getTopicStatus } from "@/server/services/status";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

type AssessmentPageProps = {
  params: Promise<{ id: string; moduleId: string; assessmentId: string }>;
};

async function load(topicId: string, moduleId: string, assessmentId: string) {
  try {
    const view = await getAssessment(assessmentId);
    return view.topicId === topicId && view.moduleId === moduleId ? view : null;
  } catch (error) {
    if (error instanceof ServiceError && error.code === "not_found") return null;
    throw error;
  }
}

/**
 * Exactly the learner fields, built field by field, so nothing graded can ride along into the
 * client props (and so the RSC payload) while the assessment is open.
 */
function seal(view: AssessmentView, opts: RichOptions): SealedItem[] {
  return view.items.map((item) => ({
    rich: richItem({ prompt: item.prompt, options: item.options, predict: item.predict }, opts),
    kind: item.kind,
    prompt: item.prompt,
    concepts: item.concepts,
    options: item.options,
    // Code challenges: the learner view only (starter, examples, counts). Never tests or solution.
    ...(item.code ? { code: item.code } : {}),
    // predict_output: the program and its line count only. Never the expected output.
    ...(item.predict ? { predict: item.predict } : {}),
    beyondSource: item.beyondSource,
    activityId: item.activityId,
    position: item.position,
    conceptNames: item.conceptNames,
    answered: item.answered,
  }));
}

export async function generateMetadata(props: AssessmentPageProps): Promise<Metadata> {
  const { id, moduleId, assessmentId } = await props.params;
  const view = await load(id, moduleId, assessmentId);
  return { title: view ? `Assessment, attempt ${view.attemptNumber}` : "Assessment not found" };
}

export default async function AssessmentPage(props: AssessmentPageProps) {
  const { id, moduleId, assessmentId } = await props.params;
  const [topic, view] = await Promise.all([getTopic(id), load(id, moduleId, assessmentId)]);
  if (!topic || !view) notFound();

  const path = await getLearningPath(topic.id);
  const mod = path.modules.find((m) => m.id === moduleId);
  const next = mod ? path.modules.find((m) => m.position === mod.position + 1) : undefined;
  const moduleHref = `/topics/${topic.id}/modules/${moduleId}`;
  const status = view.status === "generating" ? await getTopicStatus(topic.id) : null;
  const submitted = view.outcome !== undefined;
  const rich: RichOptions = { fallbackLang: topicCodeLang(topic) };

  return (
    <div className="space-y-12">
      {status ? <LiveRefresh initial={status} /> : null}
      <Breadcrumbs
        items={[
          ...topicCrumbs(topic),
          { label: `Module ${mod?.position ?? ""}`.trim(), href: moduleHref },
          { label: `Assessment ${view.attemptNumber}` },
        ]}
      />

      <header className="reveal relative space-y-3">
        <span className="marginalia top-1" aria-hidden>
          M{mod?.position ?? ""}
        </span>
        <p className="font-mono text-xs tracking-wide text-margin uppercase">
          Assessment · attempt {view.attemptNumber}
        </p>
        <h1 className="font-display text-4xl leading-[1.08] tracking-[-0.025em] text-balance sm:text-5xl">
          {mod?.title ?? "Assessment"}
        </h1>
        {view.status === "in_progress" ? (
          <p className="max-w-prose border-l-2 border-margin/50 pl-4 text-lg text-muted-foreground italic">
            Answer from memory, in your own words. Each answer is saved as you go; scores and model
            answers stay sealed until you hand in.
          </p>
        ) : null}
      </header>

      {submitted && view.outcome ? (
        <OutcomeView
          view={{ ...view, outcome: view.outcome }}
          items={view.items.map((item) => ({
            ...item,
            rich: richItem(item, rich),
            result: item.result
              ? {
                  ...item.result,
                  rich: richResult(item.result, {
                    ...rich,
                    ...(item.code ? { codeLang: item.code.language } : {}),
                  }),
                }
              : undefined,
          }))}
          rules={getConfig().assessment}
          nextModule={
            view.outcome.outcome === "passed" && next
              ? { id: next.id, position: next.position, title: next.title }
              : null
          }
        />
      ) : view.status === "in_progress" ? (
        <AssessmentRunner
          rules={challengeRules()}
          topicId={topic.id}
          moduleId={moduleId}
          assessmentId={view.id}
          items={seal(view, rich)}
        />
      ) : view.status === "generating" ? (
        <div
          role="status"
          className="space-y-2 rounded-md border border-border bg-card/60 px-5 py-6"
        >
          <p className="flex items-center gap-3 font-display text-xl italic">
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-status-busy" />
            Writing questions you have not seen before...
          </p>
          <p className="text-muted-foreground">
            This takes a minute or two. The page opens the first question when they are ready.
          </p>
        </div>
      ) : (
        <div role="alert" className="space-y-3">
          <p className="text-lg italic">This assessment could not be written. {view.error ?? ""}</p>
          <Link
            href={`${moduleHref}#section-3`}
            className="underline decoration-margin underline-offset-4"
          >
            Back to the module to start it again
          </Link>
        </div>
      )}
    </div>
  );
}
