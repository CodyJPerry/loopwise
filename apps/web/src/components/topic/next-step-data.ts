// Server-side glue between the services and the pure decision in lib/next-step.ts.
import { settled } from "@/components/notebook-section";
import { getConfig } from "@/config";
import { decideNextStep, toNextStepInput, type NextStep } from "@/lib/next-step";
import { getAssessment, type ModuleProgress } from "@/server/services/assessments";

/** The next step for a module, reading the saved count of an in-progress assessment if any. */
export async function nextStepFor(progress: ModuleProgress): Promise<NextStep> {
  const active = progress.assessments.find((a) => a.id === progress.activeAssessmentId);
  const view =
    active?.status === "in_progress"
      ? await settled(getAssessment(active.id), "active assessment")
      : null;
  return decideNextStep(
    toNextStepInput(progress, {
      now: new Date(),
      rules: getConfig().mastery,
      activeCounts: view ? { answered: view.answered, total: view.total } : null,
    }),
  );
}
