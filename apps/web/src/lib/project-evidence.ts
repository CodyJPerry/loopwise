// Pure: turns a ready project review into one score per concept, for mastery evidence.
// No database, no clock; `services/project-evidence.ts` applies the result.
import type { StoryStatus } from "@/lib/project-view";

/** What a story's review status is worth as evidence. `cannot_tell` is skipped, not scored. */
export const STORY_EVIDENCE_SCORE: Record<Exclude<StoryStatus, "cannot_tell">, number> = {
  met: 1,
  partly: 0.5,
  not_yet: 0,
};

export type EvidenceStory = { id: string; required: boolean; concepts?: readonly string[] };
export type EvidenceResult = { story_id: string; status: StoryStatus };

export type ConceptScore = {
  conceptId: string;
  /** Mean of the scored stories that exercise this concept, 0 to 1. */
  score: number;
  /** How many stories fed the mean. */
  stories: number;
};

/**
 * Required stories only. Each story with a tag and a scorable status contributes its score to
 * every concept it names; a concept's score is the mean of its stories. Skipped: Bonus stories,
 * untagged stories, `cannot_tell`, a story the review did not mention, and keys that map to no
 * concept (the brief was written for an older key set). Result order follows `conceptKeys`.
 */
export function storyConceptScores(
  stories: readonly EvidenceStory[],
  results: readonly EvidenceResult[],
  conceptKeys: Readonly<Record<string, string>> | null,
): ConceptScore[] {
  if (!conceptKeys) return [];
  const statusOf = new Map(results.map((r) => [r.story_id, r.status]));
  const totals = new Map<string, { sum: number; count: number }>();

  for (const story of stories) {
    if (!story.required) continue;
    const status = statusOf.get(story.id);
    if (!status || status === "cannot_tell") continue;
    const value = STORY_EVIDENCE_SCORE[status];
    // A key named twice on one story still counts that story once.
    for (const key of new Set(story.concepts ?? [])) {
      const conceptId = conceptKeys[key];
      if (!conceptId) continue;
      const total = totals.get(conceptId) ?? { sum: 0, count: 0 };
      total.sum += value;
      total.count += 1;
      totals.set(conceptId, total);
    }
  }

  const order = Object.values(conceptKeys);
  return [...totals.entries()]
    .map(([conceptId, { sum, count }]) => ({ conceptId, score: sum / count, stories: count }))
    .sort((a, b) => order.indexOf(a.conceptId) - order.indexOf(b.conceptId));
}

/** Most concepts a brief is offered (keys `c1` to `c40`; the schema allows two digits). */
export const MAX_CONCEPT_OFFERS = 40;

export type ConceptOffer = { key: string; id: string; name: string; courseNumber: number | null };

/**
 * Picks the concepts a brief may tag stories with and gives them keys `c1`, `c2`... A course
 * project passes one list (courseNumber null). A capstone passes one list per course, in course
 * order, and takes one concept from each in turn so every course is represented before any gets a
 * second. Each list is already in the order it should be offered in (easier concepts first).
 */
export function pickConceptOffers(
  lists: readonly {
    courseNumber: number | null;
    concepts: readonly { id: string; name: string }[];
  }[],
  max: number = MAX_CONCEPT_OFFERS,
): ConceptOffer[] {
  const picked: Omit<ConceptOffer, "key">[] = [];
  const seen = new Set<string>();
  for (let round = 0; picked.length < max; round++) {
    let tookAny = false;
    for (const list of lists) {
      const concept = list.concepts[round];
      if (!concept) continue;
      tookAny = true;
      if (seen.has(concept.id) || picked.length >= max) continue;
      seen.add(concept.id);
      picked.push({ id: concept.id, name: concept.name, courseNumber: list.courseNumber });
    }
    if (!tookAny) break;
  }
  return picked.map((c, i) => ({ key: `c${i + 1}`, ...c }));
}
