// Keeps the contracts package's copies of web constants in step with the web app.
import { DRAFT_BUDGET, DRAFT_MAX_COURSES, OBJECTIVE_VERBS } from "contracts";
import { describe, expect, it } from "vitest";
import { MAX_COURSES, PROGRAM_DEPTH_HOURS, PROGRAM_DEPTHS } from "@/lib/course-state";
import * as verbs from "@/lib/objective-verbs";
import { weeksEstimate } from "@/lib/program-draft";

describe("draft constants", () => {
  it("matches the depth hour budgets and the course limit", () => {
    for (const depth of PROGRAM_DEPTHS) {
      expect(DRAFT_BUDGET[depth].hours).toBe(PROGRAM_DEPTH_HOURS[depth]);
      expect(DRAFT_BUDGET[depth].courses[1]).toBeLessThanOrEqual(MAX_COURSES);
    }
    expect(DRAFT_MAX_COURSES).toBe(MAX_COURSES);
  });

  it("re-exports the objective verbs", () => {
    expect(verbs.OBJECTIVE_VERBS).toBe(OBJECTIVE_VERBS);
    expect(verbs.startsWithObjectiveVerb("Build a thing")).toBe(true);
  });

  it("estimates weeks at the learner's pace", () => {
    expect(weeksEstimate(40, 5)).toBe(8);
    expect(weeksEstimate(41, 5)).toBe(9);
    expect(weeksEstimate(2, 10)).toBe(1);
    expect(weeksEstimate(40, undefined)).toBeNull();
    expect(weeksEstimate(40, 0)).toBeNull();
  });
});
