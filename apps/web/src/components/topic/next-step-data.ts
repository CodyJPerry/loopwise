// Server-side glue between the services and the pure decision in lib/next-step.ts.
import { settled } from "@/lib/settled";
import { getConfig } from "@/config";
import {
  decideNextStep,
  toNextStepInput,
  type LessonsForStep,
  type NextStep,
} from "@/lib/next-step";
import { getAssessment, type ModuleProgress } from "@/server/services/assessments";
import { getLessons } from "@/server/services/lessons";

/** The next step for a module, reading the saved count of an in-progress assessment if any. */
export async function nextStepFor(progress: ModuleProgress): Promise<NextStep> {
  const active = progress.assessments.find((a) => a.id === progress.activeAssessmentId);
  const view =
    active?.status === "in_progress"
      ? await settled(getAssessment(active.id), "active assessment")
      : null;
  const lessons = await lessonsForStep(progress);
  return decideNextStep(
    toNextStepInput(progress, {
      now: new Date(),
      rules: getConfig().mastery,
      activeCounts: view ? { answered: view.answered, total: view.total } : null,
      lessons,
    }),
  );
}

/** The module's lessons for the step decision; a mastered module never needs them. */
async function lessonsForStep(progress: ModuleProgress): Promise<LessonsForStep | null> {
  if (progress.state === "mastered") return null;
  const state = await settled(getLessons(progress.module.id), "module lessons");
  if (!state) return null;
  const next = state.lessons.find((l) => !l.read);
  return {
    gateOpen: state.gate.open,
    status: state.status,
    next: next ? { position: next.position, title: next.title, minutes: next.minutes } : null,
    count: state.lessons.length,
  };
}
