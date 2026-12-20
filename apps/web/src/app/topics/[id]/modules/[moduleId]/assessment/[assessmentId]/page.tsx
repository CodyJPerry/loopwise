import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AssessmentRunner, type SealedItem } from "@/components/assessment/assessment-runner";
import { OutcomeView } from "@/components/assessment/outcome-view";
import { LiveRefresh } from "@/components/live-refresh";
import { ExitBar, FOCUS_COLUMN, WaitingCard } from "@/components/quiz/focus";
import { getConfig } from "@/config";
import { challengeRules } from "@/lib/challenge-rules";
import { cn } from "@/lib/utils";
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

  const title = mod
    ? `Module ${mod.position} assessment, attempt ${view.attemptNumber}`
    : `Assessment, attempt ${view.attemptNumber}`;
  const exit = { href: `${moduleHref}#section-3`, label: "Exit assessment" };

  if (!submitted && view.status === "in_progress") {
    return (
      <AssessmentRunner
        rules={challengeRules()}
        topicId={topic.id}
        moduleId={moduleId}
        assessmentId={view.id}
        items={seal(view, rich)}
        title={`${title}: ${mod?.title ?? ""}`}
        exit={exit}
      />
    );
  }

  return (
    <div className={cn(FOCUS_COLUMN, "space-y-6")}>
      {status ? <LiveRefresh initial={status} /> : null}
      <ExitBar exit={submitted ? { href: moduleHref, label: "Back to the module" } : exit} />
      <header className="space-y-1">
        <p className="text-sm font-semibold text-muted-foreground">{title}</p>
        <h1 className="text-[2rem] leading-[1.1] font-extrabold tracking-[-0.035em] text-balance">
          {mod?.title ?? "Assessment"}
        </h1>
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
      ) : view.status === "generating" ? (
        <WaitingCard title="Writing questions you have not seen before...">
          This takes a minute or two. The page opens the first question when they are ready.
        </WaitingCard>
      ) : (
        <div role="alert" className="space-y-3 rounded-xl border border-border bg-card p-5">
          <p className="text-[0.9375rem]">
            This assessment could not be written. {view.error ?? ""}
          </p>
          <Link
            href={`${moduleHref}#section-3`}
            className="text-sm font-semibold text-primary hover:underline"
          >
            Back to the module to start it again
          </Link>
        </div>
      )}
    </div>
  );
}
