import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Breadcrumbs, topicCrumbs } from "@/components/breadcrumbs";
import { LockedNotice, isLockedError } from "@/components/module/locked-notice";
import { QuizRunner } from "@/components/quiz/quiz-runner";
import { QuizWaiting } from "@/components/quiz/quiz-waiting";
import { challengeRules } from "@/lib/challenge-rules";
import { ServiceError } from "@/server/errors";
import { richLearnerItems, topicCodeLang } from "@/server/highlight";
import { getModuleQuiz, type ModuleQuiz } from "@/server/services/quizzes";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

type QuizPageProps = { params: Promise<{ id: string; moduleId: string }> };

type Loaded = { kind: "quiz"; quiz: ModuleQuiz } | { kind: "locked"; message: string };

/** The learner view only: getModuleQuiz strips answers and rubrics until an attempt exists. */
async function loadQuiz(topicId: string, moduleId: string): Promise<Loaded | null> {
  try {
    const quiz = await getModuleQuiz(moduleId);
    return quiz.module.topicId === topicId ? { kind: "quiz", quiz } : null;
  } catch (error) {
    if (error instanceof ServiceError && error.code === "not_found") return null;
    if (isLockedError(error)) return { kind: "locked", message: error.message };
    throw error;
  }
}

export async function generateMetadata(props: QuizPageProps): Promise<Metadata> {
  const { id, moduleId } = await props.params;
  const loaded = await loadQuiz(id, moduleId);
  if (loaded?.kind === "locked") return { title: "Locked module" };
  return { title: loaded ? `Quiz: ${loaded.quiz.module.title}` : "Quiz not found" };
}

export default async function QuizPage(props: QuizPageProps) {
  const { id, moduleId } = await props.params;
  const [topic, loaded] = await Promise.all([getTopic(id), loadQuiz(id, moduleId)]);
  if (!topic || !loaded) notFound();
  if (loaded.kind === "locked") {
    return (
      <LockedNotice
        message={loaded.message}
        moduleHref={`/topics/${topic.id}/modules/${moduleId}`}
        crumbs={[...topicCrumbs(topic), { label: "Locked module" }]}
      />
    );
  }
  const { quiz } = loaded;
  const { module } = quiz;
  const ready = module.quizStatus === "ready" && quiz.items.length > 0;

  return (
    <div className="space-y-12">
      <Breadcrumbs
        items={[
          ...topicCrumbs(topic),
          { label: `Module ${module.position}`, href: `/topics/${topic.id}/modules/${module.id}` },
          { label: "Quiz" },
        ]}
      />

      <header className="reveal relative space-y-3">
        <span className="marginalia top-1" aria-hidden>
          M{module.position}
        </span>
        <p className="font-mono text-xs tracking-wide text-margin uppercase">
          Module {module.position} quiz
        </p>
        <h1 className="font-display text-4xl leading-[1.08] tracking-[-0.025em] text-balance">
          {module.title}
        </h1>
        <p className="max-w-prose border-l-2 border-margin/50 pl-4 text-lg text-muted-foreground italic">
          {module.goal}
        </p>
      </header>

      {ready ? (
        <QuizRunner
          rules={challengeRules()}
          topicId={topic.id}
          moduleId={module.id}
          items={richLearnerItems(quiz.items, { fallbackLang: topicCodeLang(topic) })}
        />
      ) : module.quizStatus === "ready" ? (
        <p className="rounded-md border border-dashed border-border px-4 py-5 text-muted-foreground italic">
          This quiz has no questions. Go back to the topic and try writing it again.
        </p>
      ) : (
        <QuizWaiting
          topicId={topic.id}
          moduleId={module.id}
          status={module.quizStatus}
          error={module.quizError}
        />
      )}
    </div>
  );
}
