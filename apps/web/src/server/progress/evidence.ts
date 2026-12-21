// Evidence queries for the mastery rules: score, written-answer count and distinct local days
// per concept. Counts practice attempts and submitted assessment attempts (not those of an assessment still in progress). The days are computed in
// LOOPWISE_TIMEZONE in JavaScript (Intl), not with SQL date() on UTC.
import { and, asc, eq, gte, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  conceptMastery,
  concepts,
  moduleConcepts,
} from "@/server/db/schema";
import type { ConceptEvidence } from "./rules";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Queryable = Db | Tx;

export type ModuleConceptEvidence = {
  conceptId: string;
  slug: string;
  name: string;
  evidence: ConceptEvidence;
};

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The local calendar day ("2026-12-19") of an instant in an IANA time zone. */
export function localDayKey(at: Date, timezone: string): string {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    // en-CA formats as YYYY-MM-DD.
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(timezone, formatter);
  }
  return formatter.format(at);
}

/**
 * Kinds that are NOT written evidence: multiple choice and select all are recognition, predict_output is
 * recall (tracing code), while the mastery rule's written requirement is about explaining.
 */
export const NOT_WRITTEN_KINDS = ["multiple_choice", "multi_select", "predict_output"] as const;

export const isWrittenKind = (kind: string) =>
  !(NOT_WRITTEN_KINDS as readonly string[]).includes(kind);

const EMPTY_EVIDENCE: ConceptEvidence = { score: null, writtenAttempts: 0, distinctDays: 0 };

/** Evidence for the given concepts. Every requested id is present in the result. */
export async function getConceptEvidence(
  db: Queryable = defaultDb,
  conceptIds: readonly string[],
  timezone: string,
): Promise<Map<string, ConceptEvidence>> {
  const ids = [...new Set(conceptIds)];
  const result = new Map<string, ConceptEvidence>(ids.map((id) => [id, { ...EMPTY_EVIDENCE }]));
  if (ids.length === 0) return result;

  const [scoreRows, attemptRows] = await Promise.all([
    db
      .select({ conceptId: conceptMastery.conceptId, score: conceptMastery.score })
      .from(conceptMastery)
      .where(inArray(conceptMastery.conceptId, ids)),
    db
      .select({
        conceptId: activityConcepts.conceptId,
        createdAt: attempts.createdAt,
        kind: sql<string>`${activities.payload}->>'kind'`,
      })
      .from(attempts)
      .innerJoin(activities, eq(activities.id, attempts.activityId))
      .innerJoin(activityConcepts, eq(activityConcepts.activityId, activities.id))
      .leftJoin(assessments, eq(assessments.id, activities.assessmentId))
      .where(
        and(
          inArray(activityConcepts.conceptId, ids),
          // Answers to an assessment still being taken are invisible, like their scores:
          // they must not move the days or written counts either.
          or(isNull(assessments.id), notInArray(assessments.status, ["generating", "in_progress"])),
        ),
      ),
  ]);

  for (const row of scoreRows) result.get(row.conceptId)!.score = row.score;

  const days = new Map<string, Set<string>>();
  for (const row of attemptRows) {
    const evidence = result.get(row.conceptId)!;
    if (isWrittenKind(row.kind)) evidence.writtenAttempts += 1;
    const set = days.get(row.conceptId) ?? new Set<string>();
    set.add(localDayKey(row.createdAt, timezone));
    days.set(row.conceptId, set);
  }
  for (const [conceptId, set] of days) result.get(conceptId)!.distinctDays = set.size;

  return result;
}

/** Evidence for every concept in a module, in the module's concept name order. */
export async function getModuleConceptEvidence(
  db: Queryable = defaultDb,
  moduleId: string,
  timezone: string,
): Promise<ModuleConceptEvidence[]> {
  const rows = await db
    .select({ conceptId: concepts.id, slug: concepts.slug, name: concepts.name })
    .from(moduleConcepts)
    .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
    .where(eq(moduleConcepts.moduleId, moduleId))
    .orderBy(asc(concepts.name));
  const evidence = await getConceptEvidence(
    db,
    rows.map((r) => r.conceptId),
    timezone,
  );
  return rows.map((r) => ({ ...r, evidence: evidence.get(r.conceptId)! }));
}

/**
 * Written (non-multiple-choice) graded attempts per concept made at or after `since`. Used to
 * tell whether a prescription has been worked: "a new graded written answer after the Not Yet".
 * `practiceOnly` leaves out assessment items.
 */
export async function countWrittenAttemptsSince(
  db: Queryable = defaultDb,
  conceptIds: readonly string[],
  since: Date,
  options: { practiceOnly?: boolean } = {},
): Promise<Map<string, number>> {
  const ids = [...new Set(conceptIds)];
  const result = new Map<string, number>(ids.map((id) => [id, 0]));
  if (ids.length === 0) return result;

  const rows = await db
    .select({ conceptId: activityConcepts.conceptId, count: sql<number>`count(*)::int` })
    .from(attempts)
    .innerJoin(activities, eq(activities.id, attempts.activityId))
    .innerJoin(activityConcepts, eq(activityConcepts.activityId, activities.id))
    .where(
      and(
        inArray(activityConcepts.conceptId, ids),
        gte(attempts.createdAt, since),
        notInArray(sql<string>`${activities.payload}->>'kind'`, [...NOT_WRITTEN_KINDS]),
        // practiceOnly: ignore assessment answers, so the Not Yet's own answers never count as
        // "new" practice even when they share a timestamp with the submit.
        ...(options.practiceOnly ? [isNull(activities.assessmentId)] : []),
      ),
    )
    .groupBy(activityConcepts.conceptId);
  for (const row of rows) result.set(row.conceptId, row.count);
  return result;
}
