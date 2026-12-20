import { describe, expect, it } from "vitest";
import {
  decideAssessmentOutcome,
  decideModuleState,
  decideReadiness,
  decideRetake,
  evaluateConcept,
  formatWait,
  type ConceptEvidence,
  type MasteryRules,
  type PassRules,
} from "@/server/progress/rules";

const rules: MasteryRules = { scoreThreshold: 0.8, minDays: 2, requireWritten: true };
const pass: PassRules = { passMean: 0.8, conceptFloor: 0.6 };
const good: ConceptEvidence = { score: 0.9, writtenAttempts: 2, distinctDays: 2 };
const ev = (over: Partial<ConceptEvidence>): ConceptEvidence => ({ ...good, ...over });

describe("evaluateConcept", () => {
  it("masters a concept that meets all three requirements", () => {
    expect(evaluateConcept(good, rules)).toEqual({ mastered: true, reasons: [] });
  });

  it("treats the score threshold as inclusive", () => {
    expect(evaluateConcept(ev({ score: 0.8 }), rules).mastered).toBe(true);
    // 0.8 stored as a 32-bit real comes back as 0.800000011920929 or similar; tolerance covers it.
    expect(evaluateConcept(ev({ score: Math.fround(0.8) - 1e-10 }), rules).mastered).toBe(true);
    const below = evaluateConcept(ev({ score: 0.79 }), rules);
    expect(below.mastered).toBe(false);
    expect(below.reasons).toEqual(["score 0.79, needs 0.80"]);
  });

  it("a float32-rounded threshold still meets it, and a real shortfall does not", () => {
    // Math.fround(0.7) is 0.699999988: below 0.7 by 1.2e-8, which a 1e-9 tolerance would reject.
    const at07: MasteryRules = { ...rules, scoreThreshold: 0.7 };
    expect(evaluateConcept(ev({ score: Math.fround(0.7) }), at07).mastered).toBe(true);
    expect(evaluateConcept(ev({ score: 0.7 - 1e-4 }), at07).mastered).toBe(false);
  });

  it("reports a never-attempted concept (null score)", () => {
    const result = evaluateConcept({ score: null, writtenAttempts: 0, distinctDays: 0 }, rules);
    expect(result.mastered).toBe(false);
    expect(result.reasons).toEqual([
      "no graded answers yet, needs score 0.80",
      "needs at least one written answer",
      "answered on 0 of 2 days",
    ]);
  });

  it("requires a written answer only when configured", () => {
    const mcOnly = ev({ writtenAttempts: 0 });
    expect(evaluateConcept(mcOnly, rules)).toEqual({
      mastered: false,
      reasons: ["needs at least one written answer"],
    });
    expect(evaluateConcept(mcOnly, { ...rules, requireWritten: false }).mastered).toBe(true);
  });

  it("applies the distinct-days boundary", () => {
    expect(evaluateConcept(ev({ distinctDays: 1 }), rules).reasons).toEqual([
      "answered on 1 of 2 days",
    ]);
    expect(evaluateConcept(ev({ distinctDays: 2 }), rules).mastered).toBe(true);
    expect(evaluateConcept(ev({ distinctDays: 3 }), rules).mastered).toBe(true);
  });

  it("honours custom thresholds and singular wording", () => {
    const custom: MasteryRules = { scoreThreshold: 0.5, minDays: 1, requireWritten: false };
    expect(
      evaluateConcept({ score: 0.5, writtenAttempts: 0, distinctDays: 1 }, custom).mastered,
    ).toBe(true);
    expect(
      evaluateConcept({ score: 0.5, writtenAttempts: 0, distinctDays: 0 }, custom).reasons,
    ).toEqual(["answered on 0 of 1 day"]);
  });

  it("lists every unmet requirement together", () => {
    const result = evaluateConcept({ score: 0.62, writtenAttempts: 0, distinctDays: 1 }, rules);
    expect(result.reasons).toEqual([
      "score 0.62, needs 0.80",
      "needs at least one written answer",
      "answered on 1 of 2 days",
    ]);
  });
});

describe("decideModuleState", () => {
  const long = new Date("2026-12-19T12:00:00Z");

  it("opens module 1 (no previous module)", () => {
    expect(
      decideModuleState({
        position: 1,
        masteredAt: null,
        previousModule: null,
        crossModulePrereqs: [],
      }),
    ).toEqual({ state: "open", reasons: [] });
  });

  it("locks a module until the previous one is mastered, naming it", () => {
    const result = decideModuleState({
      position: 2,
      masteredAt: null,
      previousModule: { title: "What a closure is", masteredAt: null },
      crossModulePrereqs: [],
    });
    expect(result).toEqual({
      state: "locked",
      reasons: ['Pass the "What a closure is" assessment first'],
    });
  });

  it("locks every unmastered module of a locked course with the course reason alone", () => {
    const reason = "Finish Course 1: Foundations first.";
    // Module 1 would otherwise be open; a later module would also have module reasons.
    expect(
      decideModuleState({
        position: 1,
        masteredAt: null,
        previousModule: null,
        crossModulePrereqs: [],
        courseLockReason: reason,
      }),
    ).toEqual({ state: "locked", reasons: [reason] });
    expect(
      decideModuleState({
        position: 3,
        masteredAt: null,
        previousModule: { title: "B", masteredAt: null },
        crossModulePrereqs: [{ conceptName: "Scope", satisfied: false }],
        courseLockReason: reason,
      }),
    ).toEqual({ state: "locked", reasons: [reason] });
  });

  it("keeps a mastered module mastered whatever the course says (sticky)", () => {
    expect(
      decideModuleState({
        position: 1,
        masteredAt: long,
        previousModule: null,
        crossModulePrereqs: [],
        courseLockReason: "Finish Course 1: Foundations first.",
      }),
    ).toEqual({ state: "mastered", reasons: [] });
  });

  it("ignores a null or missing course lock", () => {
    for (const courseLockReason of [null, undefined]) {
      expect(
        decideModuleState({
          position: 1,
          masteredAt: null,
          previousModule: null,
          crossModulePrereqs: [],
          courseLockReason,
        }),
      ).toEqual({ state: "open", reasons: [] });
    }
  });

  it("opens a module once the previous one is mastered", () => {
    expect(
      decideModuleState({
        position: 2,
        masteredAt: null,
        previousModule: { title: "A", masteredAt: long },
        crossModulePrereqs: [{ conceptName: "Scope", satisfied: true }],
      }),
    ).toEqual({ state: "open", reasons: [] });
  });

  it("locks on an unsatisfied cross-module prerequisite even when the previous module is mastered", () => {
    const result = decideModuleState({
      position: 3,
      masteredAt: null,
      previousModule: { title: "B", masteredAt: long },
      crossModulePrereqs: [
        { conceptName: "Scope", satisfied: true },
        { conceptName: "Hoisting", satisfied: false },
      ],
    });
    expect(result.state).toBe("locked");
    expect(result.reasons).toEqual(['Master the prerequisite concept "Hoisting" first']);
  });

  it("collects both kinds of reason", () => {
    const result = decideModuleState({
      position: 3,
      masteredAt: null,
      previousModule: { title: "B", masteredAt: null },
      crossModulePrereqs: [{ conceptName: "Hoisting", satisfied: false }],
    });
    expect(result.reasons).toHaveLength(2);
  });

  it("keeps a mastered module mastered whatever its inputs say (sticky)", () => {
    expect(
      decideModuleState({
        position: 2,
        masteredAt: long,
        previousModule: { title: "A", masteredAt: null },
        crossModulePrereqs: [{ conceptName: "Scope", satisfied: false }],
      }),
    ).toEqual({ state: "mastered", reasons: [] });
  });
});

describe("decideReadiness", () => {
  const mastered = { mastered: true, reasons: [] };
  const notYet = { mastered: false, reasons: ["score 0.50, needs 0.80"] };

  it("is ready when every concept is mastered", () => {
    expect(
      decideReadiness([
        { name: "A", evaluation: mastered },
        { name: "B", evaluation: mastered },
      ]),
    ).toEqual({
      ready: true,
      missing: [],
    });
  });

  it("lists the concepts that are not mastered with their reasons", () => {
    expect(
      decideReadiness([
        { name: "A", evaluation: mastered },
        { name: "B", evaluation: notYet },
      ]),
    ).toEqual({
      ready: false,
      missing: [{ name: "B", reasons: ["score 0.50, needs 0.80"] }],
    });
  });
});

describe("decideAssessmentOutcome", () => {
  const item = (conceptSlugs: string[], score: number | null) => ({ conceptSlugs, score });

  it("is incomplete with an unanswered item, or no items", () => {
    expect(decideAssessmentOutcome([item(["a"], 1), item(["a"], null)], pass).outcome).toBe(
      "incomplete",
    );
    expect(decideAssessmentOutcome([], pass)).toMatchObject({ outcome: "incomplete", overall: 0 });
  });

  it("passes when the overall mean and every concept clear the bars", () => {
    const result = decideAssessmentOutcome(
      [item(["a"], 1), item(["a"], 0.8), item(["b"], 0.9), item(["b"], 0.8)],
      pass,
    );
    expect(result.outcome).toBe("passed");
    expect(result.overall).toBeCloseTo(0.875);
    expect(result.weakConcepts).toEqual([]);
    expect(result.perConcept).toEqual([
      { slug: "a", mean: expect.closeTo(0.9), items: 2 },
      { slug: "b", mean: expect.closeTo(0.85), items: 2 },
    ]);
  });

  it("treats the pass mean as inclusive", () => {
    expect(decideAssessmentOutcome([item(["a"], 0.8), item(["a"], 0.8)], pass).outcome).toBe(
      "passed",
    );
    expect(decideAssessmentOutcome([item(["a"], 0.79), item(["a"], 0.8)], pass).outcome).toBe(
      "not_yet",
    );
  });

  it("is Not Yet when the overall mean fails", () => {
    const result = decideAssessmentOutcome([item(["a"], 0.7), item(["b"], 0.7)], pass);
    expect(result.outcome).toBe("not_yet");
    expect(result.weakConcepts).toEqual(["a", "b"]);
  });

  it("is Not Yet when one concept is under the floor although the overall mean passes", () => {
    const items = [
      ...Array.from({ length: 9 }, () => item(["a"], 1)),
      item(["b"], 0.5), // concept b mean 0.5 < floor 0.6; overall (9 + 0.5) / 10 = 0.95
    ];
    const result = decideAssessmentOutcome(items, pass);
    expect(result.overall).toBeCloseTo(0.95);
    expect(result.outcome).toBe("not_yet");
    expect(result.weakConcepts).toEqual(["b"]);
  });

  it("applies the concept floor inclusively", () => {
    const items = [...Array.from({ length: 9 }, () => item(["a"], 1)), item(["b"], 0.6)];
    expect(decideAssessmentOutcome(items, pass).outcome).toBe("passed");
  });

  it("lists a concept as weak (below the pass mean) even when the floor lets the module pass", () => {
    const items = [...Array.from({ length: 9 }, () => item(["a"], 1)), item(["b"], 0.7)];
    const result = decideAssessmentOutcome(items, pass);
    expect(result.outcome).toBe("passed");
    expect(result.weakConcepts).toEqual(["b"]);
  });

  it("counts a multi-concept item toward each of its concepts, once", () => {
    const result = decideAssessmentOutcome([item(["a", "b", "a"], 0.9)], pass);
    expect(result.perConcept).toEqual([
      { slug: "a", mean: 0.9, items: 1 },
      { slug: "b", mean: 0.9, items: 1 },
    ]);
  });

  it("reports partial per-concept data while incomplete", () => {
    const result = decideAssessmentOutcome([item(["a"], 0.9), item(["b"], null)], pass);
    expect(result.outcome).toBe("incomplete");
    expect(result.perConcept).toEqual([{ slug: "a", mean: 0.9, items: 1 }]);
  });
});

describe("decideRetake", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const ready = { ready: true, missing: [] };
  const done = [{ conceptId: "c1", name: "Closure", newWrittenAttempts: 1 }];

  it("is allowed once cooldown is over, prescription is done and the module is ready", () => {
    expect(
      decideRetake({ now, retakeAvailableAt: now, prescription: done, readiness: ready }),
    ).toEqual({
      allowed: true,
      reasons: [],
    });
  });

  it("refuses during the cooldown and says how long is left", () => {
    const result = decideRetake({
      now,
      retakeAvailableAt: new Date("2026-12-20T15:05:00Z"),
      prescription: done,
      readiness: ready,
    });
    expect(result.allowed).toBe(false);
    expect(result.reasons).toEqual(["The retake opens in 3 h 5 min"]);
  });

  it("allows a retake exactly at the cooldown boundary, refuses one millisecond before", () => {
    const at = new Date("2026-12-20T12:00:00.000Z");
    expect(
      decideRetake({ now: at, retakeAvailableAt: at, prescription: done, readiness: ready })
        .allowed,
    ).toBe(true);
    expect(
      decideRetake({
        now: new Date(at.getTime() - 1),
        retakeAvailableAt: at,
        prescription: done,
        readiness: ready,
      }).allowed,
    ).toBe(false);
  });

  it("refuses while a prescribed concept has no new written answer", () => {
    const result = decideRetake({
      now,
      retakeAvailableAt: now,
      prescription: [
        { conceptId: "c1", name: "Closure", newWrittenAttempts: 1 },
        { conceptId: "c2", name: "Scope", newWrittenAttempts: 0 },
      ],
      readiness: ready,
    });
    expect(result.allowed).toBe(false);
    expect(result.reasons).toEqual([
      'Write a new answer about "Scope", for example in the prescribed practice set',
    ]);
  });

  it("refuses while readiness is missing, with the concept reasons", () => {
    const result = decideRetake({
      now,
      retakeAvailableAt: now,
      prescription: done,
      readiness: {
        ready: false,
        missing: [{ name: "Scope", reasons: ["score 0.50, needs 0.80"] }],
      },
    });
    expect(result.allowed).toBe(false);
    expect(result.reasons).toEqual(['"Scope" is not mastered yet (score 0.50, needs 0.80)']);
  });

  it("allows a retake when nothing was prescribed (empty prescription)", () => {
    expect(
      decideRetake({ now, retakeAvailableAt: now, prescription: [], readiness: ready }).allowed,
    ).toBe(true);
  });

  it("collects every reason at once", () => {
    const result = decideRetake({
      now,
      retakeAvailableAt: new Date(now.getTime() + 60_000),
      prescription: [{ conceptId: "c1", name: "Closure", newWrittenAttempts: 0 }],
      readiness: { ready: false, missing: [{ name: "Closure", reasons: ["x"] }] },
    });
    expect(result.reasons).toHaveLength(3);
  });
});

describe("formatWait", () => {
  it.each([
    [0, "less than a minute"],
    [-5, "less than a minute"],
    [1, "1 min"],
    [60_000, "1 min"],
    [61_000, "2 min"],
    [3_600_000, "1 h"],
    [3_660_000, "1 h 1 min"],
    [24 * 3_600_000, "24 h"],
  ])("formats %i ms as %s", (ms, expected) => {
    expect(formatWait(ms)).toBe(expected);
  });
});
