// Thin seam for queueing the generation jobs the assessment lifecycle needs. Services take an
// `enqueue` function in their deps, so tests can pass a spy instead of needing the worker.
// The queue names and the shared retry policy live in jobs/generation-jobs.ts.
import {
  enqueueAssessmentGeneration,
  enqueuePracticeSetGeneration,
} from "@/server/jobs/generation-jobs";

export type AssessmentJobName = "generate-assessment" | "generate-practice-set";
export type JobEnqueuer = (name: AssessmentJobName, payload: object) => Promise<void>;

export const enqueueGenerationJob: JobEnqueuer = async (name, payload) => {
  if (name === "generate-assessment") {
    await enqueueAssessmentGeneration((payload as { assessmentId: string }).assessmentId);
  } else {
    await enqueuePracticeSetGeneration((payload as { practiceSetId: string }).practiceSetId);
  }
};
