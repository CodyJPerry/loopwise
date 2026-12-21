import type { TopicStatus } from "@/server/services/status";

const BUSY_SOURCE = new Set(["pending", "fetching", "chunking"]);
const BUSY_GENERATION = new Set(["mapping", "pathing"]);

/** True while anything on the topic page can still change without the learner doing anything. */
export function isInFlight(status: TopicStatus): boolean {
  return (
    BUSY_GENERATION.has(status.generationStatus) ||
    status.sources.some((s) => BUSY_SOURCE.has(s.status)) ||
    status.modules.some(
      (m) =>
        m.quizStatus === "generating" ||
        m.studyGuideStatus === "generating" ||
        m.lessonsStatus === "generating" ||
        m.practiceSets.some((set) => set.status === "generating") ||
        m.assessment?.status === "generating",
    )
  );
}

/** A compact fingerprint of everything the page renders from status; changes trigger a refresh. */
export function statusFingerprint(status: TopicStatus): string {
  return JSON.stringify([
    status.generationStatus,
    status.generationError,
    status.sources.map((s) => [s.id, s.status, s.error, s.chunkCount]),
    status.modules.map((m) => [
      m.id,
      m.quizStatus,
      m.quizError,
      m.activityCount,
      m.state,
      m.studyGuideStatus,
      m.lessonsStatus,
      m.practiceSets.map((set) => [set.id, set.status]),
      m.assessment ? [m.assessment.id, m.assessment.status] : null,
    ]),
  ]);
}

/** Generation notes that mean "waiting, will retry", which the UI shows calmly, not as failure. */
export function isRetryNote(message: string | null): boolean {
  return !!message && /retry automatically|will retry/i.test(message);
}
