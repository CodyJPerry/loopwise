// Mastery-gate stages against real Postgres with a fake LlmClient: study guide, assessment and
// targeted practice (retry paths, persistence, id translation), the job processors' status
// handling, and the container scoping that keeps assessment and practice-set items out of the
// initial practice quiz. Skipped (with a reason) when Postgres is unreachable.
import type { QuizItem } from "contracts";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  concepts,
  generations,
  learningTopics,
  practiceSets,
  studyGuides,
} from "@/server/db/schema";
import { loadModuleGenContext } from "@/server/generation/module-context";
import { runAssessment, runPracticeSet, runStudyGuide } from "@/server/generation/module-stages";
import { persistPracticeSet } from "@/server/generation/persist";
import { runQuiz } from "@/server/generation/stages";
import { GenerationValidationError } from "@/server/llm/generate";
import { LlmError } from "@/server/llm/errors";
import {
  getLearningPath,
  processAssessmentJob,
  processPracticeSetJob,
  processStudyGuideJob,
} from "@/server/services/generation";
import { getPracticeSet, listPracticeSets } from "@/server/services/practice-sets";
import { getModuleQuiz } from "@/server/services/quizzes";
import { ensureStudyGuide, getStudyGuide } from "@/server/services/study-guides";
import { FakeLlmClient } from "./helpers/fake-llm";
import { reply, seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[module-stages.test] Postgres is not reachable; skipping integration tests.");
}

const c = (n: number, label: string) => ({ chunk_id: `c${n}`, label });
const rubric = {
  full: "Names the core idea.",
  partial: "Half of it.",
  wrong: "The misconception.",
};

const written = (id: string, prompt: string, concepts: string[], kind = "explain_why"): QuizItem =>
  ({
    id,
    kind,
    prompt,
    concepts,
    anchors: [
      c(
        concepts.includes("closure") ? 2 : 1,
        concepts.includes("closure") ? "#closure" : "#lexical-scoping",
      ),
    ],
    answer: "A complete model answer.",
    rubric,
    difficulty: 2,
  }) as QuizItem;

const GUIDE = {
  overview: "Where a function's variables come from, and how a closure keeps them alive.",
  concepts: [
    {
      slug: "lexical-scope",
      can_explain: ["Explain why scope follows where code is written"],
      can_do: [],
    },
    {
      slug: "closure",
      can_explain: ["Explain what a closure keeps from its outer scope"],
      can_do: ["Predict what a returned counter logs"],
    },
  ],
  key_terms: [
    {
      term: "lexical scope",
      definition: "Scope set by where code is written.",
      concept: "lexical-scope",
      anchors: [c(1, "#lexical-scoping")],
    },
    {
      term: "closure",
      definition: "A function bundled with its outer variables.",
      concept: "closure",
      anchors: [c(2, "#closure"), c(3, "#practical-closures")],
    },
  ],
  expect: [
    { kind: "explain_why", description: "Why a closure sees later changes to outer variables." },
    { kind: "predict", description: "What small snippets log." },
  ],
  read: [
    { anchor: c(1, "#lexical-scoping"), why: "Defines lexical scope." },
    { anchor: c(2, "#closure"), why: "Defines a closure." },
  ],
};

const ASSESSMENT_ITEMS = [
  written(
    "a1",
    "Two functions are nested; explain why the inner one can read a variable declared in the outer one even when called elsewhere.",
    ["lexical-scope"],
  ),
  written(
    "a2",
    "In your own words, describe how JavaScript decides which declaration a name refers to inside nested blocks.",
    ["lexical-scope"],
    "short_answer",
  ),
  written(
    "a3",
    "A returned counter function keeps counting across calls. Explain what the returned function holds on to and why.",
    ["closure"],
  ),
  written(
    "a4",
    "Describe the difference between a closure holding live references and holding copied values, using a loop as the example.",
    ["closure"],
    "short_answer",
  ),
];

describe.skipIf(!dbUp)("mastery-gate generation stages", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let module2: string;
  let conceptIds: Map<string, string>;
  const deps = (replies: unknown[]) => {
    const client = new FakeLlmClient(replies);
    return { db, client, model: "fake-model", clock: () => new Date("2026-12-19T10:00:00Z") };
  };
  const stageRows = (stage: string) =>
    db
      .select()
      .from(generations)
      .where(and(eq(generations.topicId, seed.topicId), eq(generations.stage, stage)))
      .orderBy(asc(generations.createdAt));
  const initialQuizPrompts = async () =>
    (await getModuleQuiz(seed.module1, db)).items.map((i) => i.prompt);

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Module stages fixture");
    module2 = (await getLearningPath(seed.topicId)).modules[1]!.id;
    const rows = await db
      .select({ id: concepts.id, slug: concepts.slug })
      .from(concepts)
      .where(eq(concepts.topicId, seed.topicId));
    conceptIds = new Map(rows.map((r) => [r.slug, r.id]));
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pool.end();
  });

  // ─── Study guide ───────────────────────────────────────────────────────────

  it("retries a study guide that misses a concept, then stores anchors as chunk uuids", async () => {
    const missingConcept = { study_guide: { ...GUIDE, concepts: [GUIDE.concepts[0]] } };
    const d = deps([missingConcept, { study_guide: GUIDE }]);
    const result = await runStudyGuide(seed.module1, d);
    expect(result).toMatchObject({ conceptCount: 2, keyTermCount: 2 });

    // The retry prompt carries the coverage error; both calls share one system prompt (cache).
    expect(d.client.requests).toHaveLength(2);
    expect(d.client.requests[1]!.prompt).toMatch(/closure/);
    expect(d.client.requests[0]!.system).toBe(d.client.requests[1]!.system);

    const [row] = await db.select().from(studyGuides).where(eq(studyGuides.moduleId, seed.module1));
    expect(row!.status).toBe("ready");
    expect(row!.promptVersion).toMatch(/study-guide/);
    const stored = row!.guide as unknown as typeof GUIDE;
    expect(stored.key_terms[1]!.anchors.map((a) => a.chunk_id)).toEqual([
      seed.chunks[1]!.id,
      seed.chunks[2]!.id,
    ]);
    expect(stored.read[0]!.anchor.chunk_id).toBe(seed.chunks[0]!.id);

    const view = await getStudyGuide(seed.module1, db);
    expect(view.status).toBe("ready");
    expect(view.guide!.concepts.map((x) => x.name)).toHaveLength(2);
    expect(view.guide!.keyTerms[0]!.citations[0]).toMatchObject({
      chunkId: seed.chunks[0]!.id,
      sourceId: seed.sourceId,
      position: 0,
      label: "#lexical-scoping",
    });
    expect(view.guide!.read[1]).toMatchObject({ label: "#closure", why: "Defines a closure." });

    const logged = await stageRows("study-guide");
    expect(logged.map((r) => r.validationOk)).toEqual([false, true]);
    expect(logged[0]!.moduleId).toBe(seed.module1);
  });

  it("ensureStudyGuide queues once, leaves a ready guide alone and retries a failed one", async () => {
    const enqueue = vi.fn(async () => "job-id");
    expect(await ensureStudyGuide(seed.module1, { db, enqueue })).toEqual({ status: "ready" });
    expect(enqueue).not.toHaveBeenCalled();

    await db.delete(studyGuides).where(eq(studyGuides.moduleId, seed.module1));
    const both = await Promise.all([
      ensureStudyGuide(seed.module1, { db, enqueue }),
      ensureStudyGuide(seed.module1, { db, enqueue }),
    ]);
    expect(both.map((r) => r.status)).toEqual(["generating", "generating"]);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect((await getStudyGuide(seed.module1, db)).status).toBe("generating");

    // Two invalid outputs: the job marks the guide failed with a learner-readable error.
    await processStudyGuideJob(
      seed.module1,
      { lastAttempt: false },
      deps([{ study_guide: {} }, { study_guide: {} }]),
    );
    const failed = await getStudyGuide(seed.module1, db);
    expect(failed).toMatchObject({ status: "failed", guide: null });
    expect(failed.error).toMatch(/did not pass validation/);

    expect(await ensureStudyGuide(seed.module1, { db, enqueue })).toEqual({ status: "generating" });
    expect(enqueue).toHaveBeenCalledTimes(2);
    await processStudyGuideJob(
      seed.module1,
      { lastAttempt: false },
      deps([{ study_guide: GUIDE }]),
    );
    expect((await getStudyGuide(seed.module1, db)).status).toBe("ready");
  });

  it("refuses a study guide for a locked module", async () => {
    const enqueue = vi.fn(async () => "job-id");
    await expect(ensureStudyGuide(module2, { db, enqueue })).rejects.toMatchObject({
      code: "conflict",
    });
    expect(enqueue).not.toHaveBeenCalled();
  });

  // ─── Targeted practice ─────────────────────────────────────────────────────

  it("retries a practice set that repeats a seen prompt or strays, then stores it", async () => {
    const [set] = await db
      .insert(practiceSets)
      .values({
        moduleId: seed.module1,
        reason: "targeted",
        conceptIds: [conceptIds.get("closure")!],
      })
      .returning();
    const seenPrompt = (await initialQuizPrompts()).find((p) => /closure keep/.test(p))!;
    const bad = {
      quiz: {
        module: 1,
        items: [
          written("p1", seenPrompt, ["closure"], "short_answer"),
          written("p2", "Explain what lexical scope means for a nested helper.", ["lexical-scope"]),
        ],
      },
    };
    const good = {
      quiz: {
        module: 1,
        items: [
          written(
            "p1",
            "Explain, as if teaching a friend, why a returned function can still use a variable from the function that made it.",
            ["closure"],
          ),
          written(
            "p2",
            "A loop creates three callbacks that each log i. Predict what they log with var and explain the result.",
            ["closure"],
            "predict",
          ),
          written(
            "p3",
            "Give an example where a closure lets two functions share private state, and say what stays hidden.",
            ["closure"],
            "short_answer",
          ),
        ],
      },
    };
    const d = deps([bad, good]);
    const result = await runPracticeSet(set!.id, d);
    expect(result).toMatchObject({ itemCount: 3 });
    // The seen list reached the prompt, and the retry named the repeat and the stray concept.
    expect(d.client.requests[0]!.prompt).toContain(seenPrompt);
    expect(d.client.requests[1]!.prompt).toMatch(/already-seen/);
    expect(d.client.requests[1]!.prompt).toMatch(/lexical-scope/);

    const view = await getPracticeSet(set!.id, db);
    expect(view.set).toMatchObject({
      status: "ready",
      reason: "targeted",
      itemCount: 3,
      answeredCount: 0,
    });
    expect(view.set.concepts.map((x) => x.slug)).toEqual(["closure"]);
    expect(view.items.map((i) => i.position)).toEqual([1, 2, 3]);
    for (const learnerItem of view.items) {
      expect(learnerItem).not.toHaveProperty("answer");
      expect(learnerItem).not.toHaveProperty("rubric");
      expect(learnerItem).not.toHaveProperty("anchors");
    }
    const rows = await db.select().from(activities).where(eq(activities.practiceSetId, set!.id));
    expect(rows.every((r) => r.mode === "quiz" && r.assessmentId === null)).toBe(true);
    expect((rows[0]!.payload as unknown as QuizItem).anchors[0]!.chunk_id).toBe(seed.chunks[1]!.id);

    // Practice-set items never leak into the initial quiz.
    expect(await initialQuizPrompts()).toHaveLength(2);
    expect((await listPracticeSets(seed.module1, db)).map((s) => s.id)).toContain(set!.id);
  });

  it("leaves a ready practice set with attempts intact when a late duplicate job arrives", async () => {
    const [set] = await db
      .select()
      .from(practiceSets)
      .where(and(eq(practiceSets.moduleId, seed.module1), eq(practiceSets.status, "ready")))
      .limit(1);
    const items = await db
      .select()
      .from(activities)
      .where(eq(activities.practiceSetId, set!.id))
      .orderBy(asc(activities.position));
    const [answer] = await db
      .insert(attempts)
      .values({ activityId: items[0]!.id, response: { text: "mine" }, score: 1, feedback: {} })
      .returning();

    // Duplicate job (e.g. re-queued by the startup sweep): skipped before any model call.
    const d = deps([]);
    await processPracticeSetJob(set!.id, { lastAttempt: true }, d);
    expect(d.client.requests).toHaveLength(0);

    // Even a job that slipped past that check (a race) cannot replace the items at persist time.
    const mc = await loadModuleGenContext(db, seed.module1);
    await expect(
      persistPracticeSet(
        db,
        set!.id,
        seed.module1,
        { module: 1, items: [] },
        mc.catalog,
        mc.lookup,
      ),
    ).rejects.toMatchObject({ code: "conflict" });

    // Race on the failure path: this job passed the check, then another run finished the set
    // while its call was in flight, and the call failed. The ready set must not become failed.
    await db.update(practiceSets).set({ status: "generating" }).where(eq(practiceSets.id, set!.id));
    const racing = {
      generate: async () => {
        await db.update(practiceSets).set({ status: "ready" }).where(eq(practiceSets.id, set!.id));
        throw new LlmError("usage_limit", "429: Claude usage limit reached");
      },
    };
    await processPracticeSetJob(
      set!.id,
      { lastAttempt: true },
      { db, client: racing, model: "fake-model" },
    );

    const [row] = await db.select().from(practiceSets).where(eq(practiceSets.id, set!.id));
    expect(row).toMatchObject({ status: "ready", error: null });
    const after = await db
      .select({ id: activities.id })
      .from(activities)
      .where(eq(activities.practiceSetId, set!.id))
      .orderBy(asc(activities.position));
    expect(after.map((a) => a.id)).toEqual(items.map((i) => i.id));
    const [kept] = await db.select().from(attempts).where(eq(attempts.id, answer!.id));
    expect(kept).toBeDefined();
    expect((await getPracticeSet(set!.id, db)).set.answeredCount).toBe(1);
  });

  it("keeps a set generating when a shutdown interrupts its call, even on the last attempt", async () => {
    const [set] = await db
      .insert(practiceSets)
      .values({
        moduleId: seed.module1,
        reason: "targeted",
        conceptIds: [conceptIds.get("closure")!],
      })
      .returning();
    const interrupted = new LlmError(
      "interrupted",
      "CLI stopped because the worker is shutting down",
    );
    await expect(
      processPracticeSetJob(set!.id, { lastAttempt: true }, deps([interrupted])),
    ).rejects.toMatchObject({ kind: "interrupted" });
    const [row] = await db.select().from(practiceSets).where(eq(practiceSets.id, set!.id));
    expect(row!.status).toBe("generating"); // the startup sweep re-queues it
    expect(row!.error).toMatch(/restarted mid-call/);
  });

  it("never turns a ready study guide into a failed one on a late job", async () => {
    const [before] = await db
      .select()
      .from(studyGuides)
      .where(eq(studyGuides.moduleId, seed.module1));
    expect(before!.status).toBe("ready");
    const d = deps([{ study_guide: {} }, { study_guide: {} }]);
    await processStudyGuideJob(seed.module1, { lastAttempt: true }, d);
    expect(d.client.requests).toHaveLength(0); // skipped before any call
    const [after] = await db
      .select()
      .from(studyGuides)
      .where(eq(studyGuides.moduleId, seed.module1));
    expect(after).toMatchObject({ status: "ready", error: null });
    expect(after!.guide).toEqual(before!.guide);
  });

  it("fails a practice set after two invalid outputs and rethrows transient errors", async () => {
    const [set] = await db
      .insert(practiceSets)
      .values({
        moduleId: seed.module1,
        reason: "targeted",
        conceptIds: [conceptIds.get("lexical-scope")!],
      })
      .returning();
    const limit = new LlmError("usage_limit", "429: Claude usage limit reached");
    await expect(
      processPracticeSetJob(set!.id, { lastAttempt: false }, deps([limit])),
    ).rejects.toThrow(LlmError);
    let [row] = await db.select().from(practiceSets).where(eq(practiceSets.id, set!.id));
    expect(row).toMatchObject({ status: "generating" });
    expect(row!.error).toMatch(/retry automatically/);

    const empty = { quiz: { module: 1, items: [] } };
    await processPracticeSetJob(set!.id, { lastAttempt: false }, deps([empty, empty]));
    [row] = await db.select().from(practiceSets).where(eq(practiceSets.id, set!.id));
    expect(row!.status).toBe("failed");
    expect(row!.error).toMatch(/did not pass validation/);
    expect((await getPracticeSet(set!.id, db)).items).toEqual([]);
  });

  // ─── Assessment ────────────────────────────────────────────────────────────

  it("retries an assessment that misses a concept, then starts it", async () => {
    const [assessment] = await db
      .insert(assessments)
      .values({ moduleId: seed.module1, attemptNumber: 1 })
      .returning();
    const onlyLexical = {
      quiz: {
        module: 1,
        items: [
          ASSESSMENT_ITEMS[0],
          ASSESSMENT_ITEMS[1],
          {
            ...ASSESSMENT_ITEMS[0]!,
            id: "a3",
            prompt: "Explain block scope with a let example inside an if statement.",
          },
          {
            ...ASSESSMENT_ITEMS[1]!,
            id: "a4",
            prompt:
              "Say how a function declared at the top level differs in reach from one declared inside another function.",
          },
        ],
      },
    };
    const d = deps([onlyLexical, { quiz: { module: 1, items: ASSESSMENT_ITEMS } }]);
    const result = await runAssessment(assessment!.id, d);
    expect(result.itemCount).toBe(4);
    expect(d.client.requests[1]!.prompt).toMatch(/closure/);
    // Practice prompts (initial quiz and practice sets) are in the seen list.
    for (const prompt of await initialQuizPrompts())
      expect(d.client.requests[0]!.prompt).toContain(prompt);
    expect(d.client.requests[0]!.prompt).toMatch(/returned function can still use a variable/);

    const [row] = await db.select().from(assessments).where(eq(assessments.id, assessment!.id));
    expect(row).toMatchObject({ status: "in_progress", error: null });
    expect(row!.startedAt?.toISOString()).toBe("2026-12-19T10:00:00.000Z");

    const items = await db
      .select()
      .from(activities)
      .where(eq(activities.assessmentId, assessment!.id))
      .orderBy(asc(activities.position));
    expect(items.map((i) => [i.mode, i.position, i.practiceSetId])).toEqual([
      ["assessment", 1, null],
      ["assessment", 2, null],
      ["assessment", 3, null],
      ["assessment", 4, null],
    ]);
    const links = await db
      .select()
      .from(activityConcepts)
      .where(eq(activityConcepts.activityId, items[2]!.id));
    expect(links.map((l) => l.conceptId)).toEqual([conceptIds.get("closure")]);
    expect((items[0]!.payload as unknown as QuizItem).anchors[0]!.chunk_id).toBe(
      seed.chunks[0]!.id,
    );

    // No assessment items in any practice read path.
    expect(await initialQuizPrompts()).toHaveLength(2);
    const sets = await listPracticeSets(seed.module1, db);
    const practiceItems = (await Promise.all(sets.map((s) => getPracticeSet(s.id, db)))).flatMap(
      (v) => v.items,
    );
    expect(practiceItems.some((i) => ASSESSMENT_ITEMS.some((a) => a.prompt === i.prompt))).toBe(
      false,
    );

    // A late duplicate job never replaces started questions.
    await expect(runAssessment(assessment!.id, deps([]))).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("puts earlier assessment prompts in the seen list and fails cleanly on invalid output", async () => {
    await db
      .update(assessments)
      .set({ status: "not_yet", submittedAt: new Date() })
      .where(eq(assessments.moduleId, seed.module1));
    const [second] = await db
      .insert(assessments)
      .values({ moduleId: seed.module1, attemptNumber: 2 })
      .returning();
    const repeat = { quiz: { module: 1, items: ASSESSMENT_ITEMS } };
    const d = deps([repeat, repeat]);
    await processAssessmentJob(second!.id, { lastAttempt: false }, d);
    expect(d.client.requests[0]!.prompt).toContain(ASSESSMENT_ITEMS[0]!.prompt);
    expect(d.client.requests[1]!.prompt).toMatch(/already-seen/);

    const [row] = await db.select().from(assessments).where(eq(assessments.id, second!.id));
    expect(row!.status).toBe("failed");
    expect(row!.error).toMatch(/did not pass validation/);
    expect(
      await db.select().from(activities).where(eq(activities.assessmentId, second!.id)),
    ).toEqual([]);
  });

  it("regenerates the initial quiz without touching assessment or practice-set items", async () => {
    // An answer to an assessment item must not block regenerating the initial quiz.
    const [assessmentItem] = await db
      .select()
      .from(activities)
      .where(and(eq(activities.moduleId, seed.module1), eq(activities.mode, "assessment")))
      .limit(1);
    await db.insert(attempts).values({
      activityId: assessmentItem!.id,
      response: { text: "x" },
      score: 0.5,
      feedback: {},
    });
    const before = await db
      .select({ id: activities.id })
      .from(activities)
      .where(eq(activities.moduleId, seed.module1));

    await runQuiz(seed.module1, deps([reply("quiz-module-1.json")]));

    const after = await db.select().from(activities).where(eq(activities.moduleId, seed.module1));
    const initial = after.filter((r) => r.practiceSetId === null && r.assessmentId === null);
    expect(initial).toHaveLength(2);
    expect(after.length).toBe(before.length); // replaced 2 with 2; nothing else removed
    expect(after.some((r) => r.id === assessmentItem!.id)).toBe(true);
  });

  it("throws GenerationValidationError from the runner itself after two invalid outputs", async () => {
    const [set] = await db
      .insert(practiceSets)
      .values({
        moduleId: seed.module1,
        reason: "prescription",
        conceptIds: [conceptIds.get("closure")!],
      })
      .returning();
    const d = deps([{ quiz: { module: 1, items: [] } }, { quiz: { module: 1, items: [] } }]);
    await expect(runPracticeSet(set!.id, d)).rejects.toBeInstanceOf(GenerationValidationError);
    expect(d.client.requests[0]!.prompt).toMatch(/Not Yet/);
  });
});
