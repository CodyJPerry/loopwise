import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { topicTrail } from "@/components/topic/topic-trail";
import { Placeholder } from "@/components/page-section";
import { ExitBar, FOCUS_COLUMN } from "@/components/quiz/focus";
import { LockedNotice, isLockedError, readingGateReason } from "@/components/module/locked-notice";
import { QuizRunner } from "@/components/quiz/quiz-runner";
import { QuizWaiting } from "@/components/quiz/quiz-waiting";
import { challengeRules } from "@/lib/challenge-rules";
import { cn } from "@/lib/utils";
import { ServiceError } from "@/server/errors";
import { richLearnerItems, topicCodeLang } from "@/server/highlight";
import { getModuleQuiz, type ModuleQuiz } from "@/server/services/quizzes";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

type QuizPageProps = { params: Promise<{ id: string; moduleId: string }> };

type Loaded =
  | { kind: "quiz"; quiz: ModuleQuiz }
  | { kind: "locked"; message: string }
  | { kind: "reading"; message: string };

/** The learner view only: getModuleQuiz strips answers and rubrics until an attempt exists. */
async function loadQuiz(topicId: string, moduleId: string): Promise<Loaded | null> {
  try {
    const quiz = await getModuleQuiz(moduleId);
    return quiz.module.topicId === topicId ? { kind: "quiz", quiz } : null;
  } catch (error) {
    if (error instanceof ServiceError && error.code === "not_found") return null;
    if (isLockedError(error)) return { kind: "locked", message: error.message };
    const reading = await readingGateReason(error, moduleId);
    if (reading) return { kind: "reading", message: reading };
    throw error;
  }
}

export async function generateMetadata(props: QuizPageProps): Promise<Metadata> {
  const { id, moduleId } = await props.params;
  const loaded = await loadQuiz(id, moduleId);
  if (loaded?.kind === "locked") return { title: "Locked module" };
  if (loaded?.kind === "reading") return { title: "Read the lessons first" };
  return { title: loaded ? `Quiz: ${loaded.quiz.module.title}` : "Quiz not found" };
}

export default async function QuizPage(props: QuizPageProps) {
  const { id, moduleId } = await props.params;
  const [topic, loaded] = await Promise.all([getTopic(id), loadQuiz(id, moduleId)]);
  if (!topic || !loaded) notFound();
  if (loaded.kind !== "quiz") {
    const reading = loaded.kind === "reading";
    return (
      <LockedNotice
        message={loaded.message}
        moduleHref={`/topics/${topic.id}/modules/${moduleId}`}
        crumbs={[...(await topicTrail(topic)), { label: reading ? "Quiz" : "Locked module" }]}
        reading={reading}
      />
    );
  }
  const { quiz } = loaded;
  const { module } = quiz;
  const ready = module.quizStatus === "ready" && quiz.items.length > 0;

  const moduleHref = `/topics/${topic.id}/modules/${module.id}`;
  const title = `Module ${module.position} quiz: ${module.title}`;

  if (ready) {
    return (
      <QuizRunner
        rules={challengeRules()}
        topicId={topic.id}
        moduleId={module.id}
        items={richLearnerItems(quiz.items, { fallbackLang: topicCodeLang(topic) })}
        title={title}
        exitLabel="Exit quiz"
      />
    );
  }

  return (
    <div className={cn(FOCUS_COLUMN, "space-y-6")}>
      <ExitBar exit={{ href: moduleHref, label: "Exit quiz" }} />
      <h1 className="text-[1.75rem] leading-tight font-extrabold tracking-[-0.03em]">{title}</h1>
      {module.quizStatus === "ready" ? (
        <Placeholder>
          This quiz has no questions. Go back to the topic and try writing it again.
        </Placeholder>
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
