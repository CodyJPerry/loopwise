// Mastery evidence from project reviews, against real Postgres with a fake model and fetcher.
// Covers: scores move by computeMastery exactly, an enrolled concept's FSRS fields stay byte
// identical, no attempts rows and no module state change, and idempotency (a failed review applies
// nothing, a retry applies once, a second ready event and the same commit apply nothing).
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));

const masteryFailure = vi.hoisted(() => ({ onCall: 0, calls: 0 }));
vi.mock("@/server/services/mastery", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/services/mastery")>();
  return {
    ...original,
    applyAttemptToMastery: async (...args: Parameters<typeof original.applyAttemptToMastery>) => {
      masteryFailure.calls += 1;
      if (masteryFailure.onCall > 0 && masteryFailure.calls === masteryFailure.onCall) {
        throw new Error("mastery write failed");
      }
      return original.applyAttemptToMastery(...args);
    },
  };
});

import { db, pool } from "@/server/db/client";
import {
  activities,
  attempts,
  conceptMastery,
  concepts,
  courseProjects,
  learningPaths,
  learningTopics,
  pathModules,
  programCourses,
  projectSubmissions,
  programs,
} from "@/server/db/schema";
import { computeMastery } from "@/server/mastery/compute";
import { applyReviewEvidence } from "@/server/services/project-evidence";
import { createProgram, deleteProgram, getProgram } from "@/server/services/programs";
import {
  getProjectForCourse,
  retrySubmission,
  runProjectReview,
  submitProject,
  type ProjectDeps,
} from "@/server/services/projects";
import { sanitizeMastery } from "@/server/services/mastery";
import { FakeLlmClient } from "./helpers/fake-llm";
import { BUNDLE, MANIFEST, insertProject, projectReview, taggedBrief } from "./helpers/projects";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[project-evidence.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const programIds: string[] = [];
const topicIds: string[] = [];
const NOW = new Date("2026-12-10T12:00:00Z");
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SUBMIT = { repoUrl: "https://github.com/pj-owner/pj-repo" };

const fetchedAt = (sha: string) => async () => ({
  commitSha: sha,
  isPrivate: true,
  files: BUNDLE,
  manifest: MANIFEST,
});

type Deps = ProjectDeps & { client: FakeLlmClient };
const depsWith = (replies: unknown[], over: Partial<Omit<ProjectDeps, "client">> = {}): Deps => ({
  db,
  model: "fake-opus",
  fetchRepo: fetchedAt(SHA_A),
  clock: () => NOW,
  ...over,
  client: new FakeLlmClient(replies),
});

/** A one-course program on a seeded topic, with a tagged project over its first three concepts. */
async function fixture() {
  const { programId } = await createProgram({
    title: `PJ-${run} program`,
    subject: `pj-${run}`,
    depth: "working",
    goal: "Build things",
    courses: [{ title: "PJ course 1" }],
  });
  programIds.push(programId);
  const courseId = (await getProgram(programId)).courses[0]!.id;
  const seed = await seedTopicWithQuiz(db, `PJ-${run} topic`);
  topicIds.push(seed.topicId);
  await db
    .update(programCourses)
    .set({ topicId: seed.topicId })
    .where(eq(programCourses.id, courseId));
  const conceptRows = await db
    .select({ id: concepts.id })
    .from(concepts)
    .where(eq(concepts.topicId, seed.topicId))
    .orderBy(concepts.slug);
  if (conceptRows.length < 3) throw new Error("the fixture topic needs 3 concepts");
  const keys = { c1: conceptRows[0]!.id, c2: conceptRows[1]!.id, c3: conceptRows[2]!.id };
  const project = await insertProject(db, courseId, { brief: taggedBrief(), conceptKeys: keys });
  return { programId, courseId, topicId: seed.topicId, project, keys };
}

const mastery = async (conceptId: string) =>
  (await db.select().from(conceptMastery).where(eq(conceptMastery.conceptId, conceptId)))[0];
const submission = async (id: string) =>
  (await db.select().from(projectSubmissions).where(eq(projectSubmissions.id, id)))[0]!;
const attemptCount = async (topicId: string) =>
  (
    await db
      .select({ id: attempts.id })
      .from(attempts)
      .innerJoin(activities, eq(activities.id, attempts.activityId))
      .innerJoin(pathModules, eq(pathModules.id, activities.moduleId))
      .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
      .where(eq(learningPaths.topicId, topicId))
  ).length;
const moduleStates = async (topicId: string) =>
  (
    await db
      .select({ id: pathModules.id, masteredAt: pathModules.masteredAt })
      .from(pathModules)
      .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
      .where(eq(learningPaths.topicId, topicId))
      .orderBy(pathModules.id)
  ).map((m) => [m.id, m.masteredAt]);

const exactly = (score: number) => sanitizeMastery(computeMastery(null, score), score);

describe.skipIf(!dbUp)("project review evidence", () => {
  beforeEach(() => {
    masteryFailure.onCall = 0;
    masteryFailure.calls = 0;
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    for (const id of programIds) await deleteProgram(id).catch(() => undefined);
    for (const id of topicIds) await db.delete(learningTopics).where(eq(learningTopics.id, id));
    expect(
      await db.select({ id: programs.id }).from(programs).where(inArray(programs.id, programIds)),
    ).toEqual([]);
    expect(
      await db
        .select({ id: learningTopics.id })
        .from(learningTopics)
        .where(inArray(learningTopics.id, topicIds)),
    ).toEqual([]);
    await pool.end();
  });

  it("moves each tagged concept by computeMastery exactly, using the mean of its stories", async () => {
    const f = await fixture();
    const { submissionId } = await submitProject(f.courseId, SUBMIT, depsWith([]));
    // c1: s1 met (1) and s2 partly (0.5) -> 0.75. c2: s2 partly (0.5) and s3 not_yet (0) -> 0.25.
    // c3 only has the Bonus story, so it gets nothing.
    const review = projectReview({ s2: "partly", s3: "not_yet", s4: "met" });
    await runProjectReview(submissionId, { lastAttempt: true }, depsWith([review]));

    expect((await mastery(f.keys.c1))?.score).toBeCloseTo(exactly(0.75), 6);
    expect((await mastery(f.keys.c2))?.score).toBeCloseTo(exactly(0.25), 6);
    expect(await mastery(f.keys.c3)).toBeUndefined();
    expect(await submission(submissionId)).toMatchObject({
      status: "ready",
      verdict: "not_yet",
      evidenceConcepts: 2,
      evidenceSkipped: null,
    });
    expect((await submission(submissionId)).evidenceAppliedAt).toEqual(NOW);
    const view = await getProjectForCourse(f.courseId, depsWith([]));
    expect(view.submissions[0]!.evidence).toEqual({ applied: true, concepts: 2, skipped: null });
    expect(view.brief!.stories[1]!.concepts).toHaveLength(2);
    expect(JSON.stringify(view.brief!.stories)).not.toMatch(/"key"/);
    expect(view.brief!.stories[1]!.concepts.every((c) => c.name.length > 0)).toBe(true);
  });

  it("leaves an enrolled concept's schedule byte identical and writes no attempts or module state", async () => {
    const f = await fixture();
    const due = new Date("2026-12-20T00:00:00Z");
    const reviewed = new Date("2026-12-01T09:00:00Z");
    await db.insert(conceptMastery).values({
      conceptId: f.keys.c1,
      score: 0.6,
      attempts: 3,
      stability: 4.5,
      difficulty: 6.25,
      dueAt: due,
      lastReviewedAt: reviewed,
      reps: 2,
      fsrsState: 2,
      lapses: 1,
      enrolledAt: new Date("2026-11-20T00:00:00Z"),
    });
    const before = await mastery(f.keys.c1);
    const attemptsBefore = await attemptCount(f.topicId);
    const statesBefore = await moduleStates(f.topicId);

    const { submissionId } = await submitProject(f.courseId, SUBMIT, depsWith([]));
    await runProjectReview(submissionId, { lastAttempt: true }, depsWith([projectReview()]));

    const after = await mastery(f.keys.c1);
    expect(after!.score).toBeCloseTo(
      sanitizeMastery(computeMastery({ score: 0.6, attempts: 3 }, 1), 1),
      6,
    );
    expect(after!.attempts).toBe(4);
    for (const field of [
      "stability",
      "difficulty",
      "dueAt",
      "lastReviewedAt",
      "reps",
      "fsrsState",
      "lapses",
      "enrolledAt",
      "reviewMisses",
    ] as const) {
      expect(after![field], field).toEqual(before![field]);
    }
    expect(await attemptCount(f.topicId)).toBe(attemptsBefore);
    expect(await moduleStates(f.topicId)).toEqual(statesBefore);
  });

  it("applies nothing for a failed review, once for its retry, and nothing for a second ready event", async () => {
    const f = await fixture();
    const { submissionId } = await submitProject(f.courseId, SUBMIT, depsWith([]));
    const failing = depsWith([], {
      fetchRepo: async () => {
        throw new Error("clone failed");
      },
    });
    await runProjectReview(submissionId, { lastAttempt: true }, failing);
    expect((await submission(submissionId)).status).toBe("failed");
    expect((await submission(submissionId)).evidenceAppliedAt).toBeNull();
    expect(await mastery(f.keys.c1)).toBeUndefined();

    await retrySubmission(submissionId, depsWith([]));
    await runProjectReview(submissionId, { lastAttempt: true }, depsWith([projectReview()]));
    const once = await mastery(f.keys.c1);
    expect(once?.attempts).toBe(1);

    // A duplicate job and a direct second call both find the evidence already applied.
    await runProjectReview(submissionId, { lastAttempt: true }, depsWith([projectReview()]));
    const direct = await db.transaction((tx) => applyReviewEvidence(tx, submissionId, NOW));
    expect(direct).toEqual({ applied: false, reason: "already_applied" });
    expect((await mastery(f.keys.c1))?.attempts).toBe(1);
  });

  it("skips a second review of the same commit and applies again for a new commit", async () => {
    const f = await fixture();
    const first = (await submitProject(f.courseId, SUBMIT, depsWith([]))).submissionId;
    await runProjectReview(
      first,
      { lastAttempt: true },
      depsWith([projectReview({ s1: "not_yet" })]),
    );
    expect((await mastery(f.keys.c1))?.attempts).toBe(1);

    const same = (await submitProject(f.courseId, SUBMIT, depsWith([]))).submissionId;
    await runProjectReview(same, { lastAttempt: true }, depsWith([projectReview()]));
    expect(await submission(same)).toMatchObject({
      evidenceConcepts: 0,
      evidenceSkipped: "same_commit",
    });
    expect((await mastery(f.keys.c1))?.attempts).toBe(1);
    const view = await getProjectForCourse(f.courseId, depsWith([]));
    expect(view.submissions[0]!.evidence).toEqual({
      applied: false,
      concepts: 0,
      skipped: "same_commit",
    });

    const changed = (await submitProject(f.courseId, SUBMIT, depsWith([]))).submissionId;
    await runProjectReview(
      changed,
      { lastAttempt: true },
      depsWith([projectReview()], { fetchRepo: fetchedAt(SHA_B) }),
    );
    expect(await submission(changed)).toMatchObject({ evidenceConcepts: 2, evidenceSkipped: null });
    expect((await mastery(f.keys.c1))?.attempts).toBe(2);
  });

  it("drops a concept that was deleted since the brief was written", async () => {
    const f = await fixture();
    await db.delete(concepts).where(eq(concepts.id, f.keys.c1));
    const { submissionId } = await submitProject(f.courseId, SUBMIT, depsWith([]));
    await runProjectReview(submissionId, { lastAttempt: true }, depsWith([projectReview()]));
    expect(await submission(submissionId)).toMatchObject({ status: "ready", evidenceConcepts: 1 });
    expect(await mastery(f.keys.c1)).toBeUndefined();
    expect((await mastery(f.keys.c2))?.score).toBeCloseTo(exactly(1), 6);
  });

  it("applies nothing, without error, to a project with no concept keys", async () => {
    const f = await fixture();
    await db
      .update(courseProjects)
      .set({ conceptKeys: null })
      .where(eq(courseProjects.id, f.project.id));
    const { submissionId } = await submitProject(f.courseId, SUBMIT, depsWith([]));
    await runProjectReview(submissionId, { lastAttempt: true }, depsWith([projectReview()]));
    expect(await submission(submissionId)).toMatchObject({ status: "ready", evidenceConcepts: 0 });
    expect(await mastery(f.keys.c1)).toBeUndefined();
  });

  it("rolls the review back with its evidence when the mastery write fails midway", async () => {
    const f = await fixture();
    const { submissionId } = await submitProject(f.courseId, SUBMIT, depsWith([]));
    // The first concept is written, then the second write throws inside the same transaction.
    masteryFailure.onCall = 2;
    await runProjectReview(submissionId, { lastAttempt: true }, depsWith([projectReview()]));
    expect(masteryFailure.calls).toBeGreaterThanOrEqual(2);

    const row = await submission(submissionId);
    expect(row.status).not.toBe("ready");
    expect(row).toMatchObject({
      status: "failed",
      verdict: null,
      review: null,
      requiredMet: null,
      evidenceAppliedAt: null,
      evidenceConcepts: null,
    });
    for (const key of ["c1", "c2", "c3"] as const)
      expect(await mastery(f.keys[key])).toBeUndefined();
    expect((await getProjectForCourse(f.courseId, depsWith([]))).metAt).toBeNull();
  });
});
