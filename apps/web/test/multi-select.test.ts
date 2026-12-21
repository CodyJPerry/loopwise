// multi_select ("select all that apply"): the pure score at its boundaries, rule grading through
// gradeAndStoreAttempt with no model call (per-option feedback, misconception corrections), the
// learner view hiding which options are correct, written evidence, and review reuse priority.
// The Postgres parts are skipped (with a reason) when Postgres is unreachable.
import type { QuizItem } from "contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  concepts,
  learningTopics,
  misconceptions,
} from "@/server/db/schema";
import { getConceptEvidence } from "@/server/progress/evidence";
import { multiSelectPickError, scoreMultiSelect } from "@/server/progress/multi-select-score";
import { selectReviewItems } from "@/server/review/select";
import { gradeAndStoreAttempt } from "@/server/services/attempts";
import { toLearnerView } from "@/server/services/quizzes";
import { FakeLlmClient } from "./helpers/fake-llm";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[multi-select.test] Postgres is not reachable; skipping the database parts.");
}

// Options 0, 1 and 2 are right (k = 3); 3 and 4 are wrong.
const CORRECT = [true, true, true, false, false];

describe("scoreMultiSelect", () => {
  it("scores all right and nothing wrong as 1", () => {
    expect(scoreMultiSelect(CORRECT, [0, 1, 2])).toEqual({
      score: 1,
      correctPicks: 3,
      wrongPicks: 0,
      correctCount: 3,
      exact: true,
    });
  });

  it("takes one wrong pick off the right ones: (3 - 1) / 3", () => {
    expect(scoreMultiSelect(CORRECT, [0, 1, 2, 3]).score).toBe(0.67);
  });

  it("gives partial credit for missing one: 2 / 3", () => {
    expect(scoreMultiSelect(CORRECT, [0, 1])).toMatchObject({ score: 0.67, exact: false });
  });

  it("keeps picking everything low: (3 - 2) / 3", () => {
    expect(scoreMultiSelect(CORRECT, [0, 1, 2, 3, 4]).score).toBe(0.33);
  });

  it("never goes below 0", () => {
    expect(scoreMultiSelect(CORRECT, [3, 4]).score).toBe(0);
    expect(scoreMultiSelect(CORRECT, [0, 3, 4]).score).toBe(0);
  });

  it("refuses no picks, duplicates and out-of-range indexes", () => {
    expect(multiSelectPickError([], 5)).toBe("Pick at least one option.");
    expect(multiSelectPickError([1, 1], 5)).toBe("Pick each option at most once.");
    expect(multiSelectPickError([5], 5)).toBe("Pick only from the listed options.");
    expect(multiSelectPickError([0, 4], 5)).toBeNull();
  });
});

const keywordsItem = (misconception?: string): QuizItem => ({
  id: "q9",
  kind: "multi_select",
  prompt: "Which of these keywords declare a variable?",
  concepts: ["closure"],
  anchors: [{ chunk_id: "c2", label: "#closure" }],
  answer: "SECRET_ANSWER: var, let and const declare variables.",
  rubric: { full: "SECRET_FULL", partial: "SECRET_PARTIAL", wrong: "SECRET_WRONG" },
  difficulty: 1,
  options: [
    { text: "var", correct: true },
    { text: "let", correct: true },
    { text: "const", correct: true },
    { text: "def", correct: false, ...(misconception ? { misconception } : {}) },
    { text: "function", correct: false, misconception: "SECRET_MISCONCEPTION" },
  ],
});

describe("multi_select learner view", () => {
  it("keeps the option texts in order but never which are correct or their misconceptions", () => {
    const view = toLearnerView(keywordsItem("Python habits carry over"));
    expect(view.kind).toBe("multi_select");
    expect(view.options).toEqual([
      { index: 0, text: "var" },
      { index: 1, text: "let" },
      { index: 2, text: "const" },
      { index: 3, text: "def" },
      { index: 4, text: "function" },
    ]);
    const json = JSON.stringify(view);
    for (const secret of ["correct", "misconception", "SECRET", "answer", "rubric", "anchors"]) {
      expect(json).not.toContain(secret);
    }
  });
});

describe("multi_select review reuse", () => {
  it("is reusable in review and ranks with multiple choice, after written items", () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const candidate = (activityId: string, kind: "multi_select" | "short_answer") => ({
      activityId,
      kind,
      assessmentId: null,
      conceptIds: [activityId],
      lastAnsweredAt: null,
    });
    const selection = selectReviewItems({
      due: [{ conceptId: "a" }, { conceptId: "b" }],
      candidates: [candidate("a", "multi_select"), candidate("b", "short_answer")],
      now,
      timezone: "UTC",
      reuseMinDays: 3,
      limit: 10,
    });
    expect(selection.items.map((i) => i.kind).toSorted()).toEqual(["multi_select", "short_answer"]);
    expect(selection.starved).toEqual([]);
  });
});

describe.skipIf(!dbUp)("multi_select grading (real Postgres, no model)", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let activityId: string;
  let closureId: string;
  let knownStatement: string;
  let knownCorrection: string | null;

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Multi select fixture");
    const conceptRows = await db.select().from(concepts).where(eq(concepts.topicId, seed.topicId));
    closureId = conceptRows.find((c) => c.slug === "closure")!.id;
    const [known] = await db
      .select()
      .from(misconceptions)
      .where(eq(misconceptions.conceptId, closureId));
    knownStatement = known!.statement;
    knownCorrection = known!.correction;

    const [row] = await db
      .insert(activities)
      .values({
        moduleId: seed.module1,
        // Stored items cite chunk uuids (persist translates the model's short ids).
        payload: {
          ...keywordsItem(knownStatement),
          anchors: [{ chunk_id: seed.chunks[1]!.id, label: "#closure" }],
        } as unknown as Record<string, unknown>,
        difficulty: 1,
        position: 99,
      })
      .returning();
    activityId = row!.id;
    await db.insert(activityConcepts).values({ activityId, conceptId: closureId });
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pool.end();
  });

  const deps = () => ({ db, client: new FakeLlmClient([]), model: "fake-model" });

  it("grades a perfect answer 1.0 by rule, with no model call", async () => {
    const d = deps();
    const result = await gradeAndStoreAttempt(activityId, { optionIndexes: [2, 0, 1] }, d);
    expect(result.score).toBe(1);
    expect(result.gradedBy).toBe("rule");
    expect(result.feedback).toBe("Correct: you picked all 3 right answers.");
    expect(result.conceptsShown).toEqual(["closure"]);
    expect(result.reveal.correctOptionIndexes).toEqual([0, 1, 2]);
    expect(result.reveal.correctOptionIndex).toBeUndefined();
    expect(d.client.requests).toHaveLength(0);
  });

  it("marks every option and explains a wrong pick with the known correction", async () => {
    const result = await gradeAndStoreAttempt(activityId, { optionIndexes: [0, 1, 3] }, deps());
    expect(result.score).toBe(0.33);
    expect(result.multiSelect?.options).toEqual([
      { index: 0, text: "var", picked: true, correct: true },
      { index: 1, text: "let", picked: true, correct: true },
      { index: 2, text: "const", picked: false, correct: true },
      {
        index: 3,
        text: "def",
        picked: true,
        correct: false,
        misconception: { statement: knownStatement, correction: knownCorrection },
      },
      { index: 4, text: "function", picked: false, correct: false },
    ]);
    expect(result.feedback).toContain(
      "Not quite. You picked 2 of 3 right answers and 1 wrong one. The right answers are: var; let; const.",
    );
    if (knownCorrection) expect(result.feedback).toContain(knownCorrection);
    expect(result.conceptsMissed).toEqual(["closure"]);
    expect(result.reread).toBeDefined();
  });

  it("refuses an empty, duplicate or out-of-range answer and the wrong response shape", async () => {
    await expect(gradeAndStoreAttempt(activityId, { optionIndexes: [] }, deps())).rejects.toThrow();
    await expect(
      gradeAndStoreAttempt(activityId, { optionIndexes: [1, 1] }, deps()),
    ).rejects.toThrow("Pick each option at most once.");
    await expect(gradeAndStoreAttempt(activityId, { optionIndexes: [7] }, deps())).rejects.toThrow(
      "Pick only from the listed options.",
    );
    await expect(gradeAndStoreAttempt(activityId, { optionIndex: 0 }, deps())).rejects.toThrow(
      "Select every option that applies.",
    );
  });

  it("does not count as written evidence", async () => {
    // The two graded attempts above are the only attempts in this fixture.
    const evidence = (await getConceptEvidence(db, [closureId], "UTC")).get(closureId)!;
    expect(evidence.writtenAttempts).toBe(0);
    expect(evidence.distinctDays).toBe(1);
  });
});
