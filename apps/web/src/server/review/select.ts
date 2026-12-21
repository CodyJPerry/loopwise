// Review item selection: which already-answered or never-answered practice items to reuse for the
// concepts that are due. Pure: the service gathers candidates, this module decides.
import { localDaysBetween } from "./schedule";

export type ReviewItemKind =
  | "multiple_choice"
  | "multi_select"
  | "short_answer"
  | "explain_why"
  | "predict"
  | "apply"
  | "predict_output"
  | "code_challenge";

/** One activity that may serve review, with every concept it covers. */
export type ReviewCandidate = {
  activityId: string;
  kind: ReviewItemKind;
  /** Null for practice items. Assessment items are never reused, even if one is passed in. */
  assessmentId: string | null;
  conceptIds: string[];
  /** Most recent attempt on this activity, null if never answered. */
  lastAnsweredAt: Date | null;
};

export type DueConcept = { conceptId: string };

export type SelectedItem = {
  activityId: string;
  kind: ReviewItemKind;
  /** The due concepts this item serves (an item shared by several concepts appears once). */
  conceptIds: string[];
};

export type SelectionInput = {
  /** Due concepts in priority order (needs work first, then most overdue). */
  due: DueConcept[];
  candidates: ReviewCandidate[];
  now: Date;
  timezone: string;
  /** An item answered fewer than this many local days ago is not reused. */
  reuseMinDays: number;
  /** At most this many items. */
  limit: number;
};

export type Selection = {
  items: SelectedItem[];
  /** Due concepts with no reusable item at all: the "write new review questions" offer. */
  starved: string[];
};

/** Lower is picked first. Code challenges take minutes, so they go last. */
const KIND_PRIORITY: Record<ReviewItemKind, number> = {
  predict_output: 0,
  short_answer: 1,
  explain_why: 1,
  predict: 1,
  apply: 1,
  multiple_choice: 2,
  multi_select: 2,
  code_challenge: 3,
};

/** Minutes to answer one item of this kind. */
export const MINUTES_PER_KIND: Record<ReviewItemKind, number> = {
  multiple_choice: 0.5,
  multi_select: 1,
  predict_output: 1,
  short_answer: 2,
  explain_why: 2,
  predict: 2,
  apply: 2,
  code_challenge: 4,
};

/** Rounded whole minutes for a list of item kinds, at least 1 when there is anything to do. */
export function estimateMinutes(kinds: ReviewItemKind[]): number {
  if (kinds.length === 0) return 0;
  const total = kinds.reduce((sum, kind) => sum + MINUTES_PER_KIND[kind], 0);
  return Math.max(1, Math.round(total));
}

/** Never-answered first, then the least recently answered; the id keeps the order stable. */
function compareCandidates(a: ReviewCandidate, b: ReviewCandidate): number {
  const byKind = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
  if (byKind !== 0) return byKind;
  if (a.lastAnsweredAt === null && b.lastAnsweredAt !== null) return -1;
  if (a.lastAnsweredAt !== null && b.lastAnsweredAt === null) return 1;
  if (a.lastAnsweredAt !== null && b.lastAnsweredAt !== null) {
    const byAge = a.lastAnsweredAt.getTime() - b.lastAnsweredAt.getTime();
    if (byAge !== 0) return byAge;
  }
  return a.activityId < b.activityId ? -1 : a.activityId > b.activityId ? 1 : 0;
}

export function selectReviewItems(input: SelectionInput): Selection {
  const { due, now, timezone, reuseMinDays, limit } = input;
  const dueIds = new Set(due.map((c) => c.conceptId));

  const eligible = input.candidates.filter((candidate) => {
    if (candidate.assessmentId !== null) return false;
    if (!candidate.conceptIds.some((id) => dueIds.has(id))) return false;
    if (candidate.lastAnsweredAt === null) return true;
    return localDaysBetween(candidate.lastAnsweredAt, now, timezone) >= reuseMinDays;
  });
  eligible.sort(compareCandidates);

  const covered = new Set<string>();
  const chosen = new Set<string>();
  const items: SelectedItem[] = [];
  const starved: string[] = [];

  for (const { conceptId } of due) {
    const best = eligible.find(
      (candidate) => !chosen.has(candidate.activityId) && candidate.conceptIds.includes(conceptId),
    );
    const hasAny = eligible.some((candidate) => candidate.conceptIds.includes(conceptId));
    if (!hasAny) {
      starved.push(conceptId);
      continue;
    }
    if (covered.has(conceptId) || items.length >= limit) continue;
    if (!best) continue; // every item for it is already chosen, which covers it
    chosen.add(best.activityId);
    const served = best.conceptIds.filter((id) => dueIds.has(id));
    for (const id of served) covered.add(id);
    items.push({ activityId: best.activityId, kind: best.kind, conceptIds: served });
  }

  return { items, starved };
}
