import { describe, expect, it } from "vitest";
import {
  DRAFT_BUDGET,
  analyzeProgramDraft,
  checkCourseRedraft,
  checkProgramDraft,
  checkProgramReplan,
  draftHoursBand,
  startsWithObjectiveVerb,
  validate,
} from "../src/index.js";
import * as f from "./fixtures";


describe("schemas", () => {
  it("accept the fixtures and reject out-of-range values", () => {
    expect(validate("program-research", f.programResearch()).ok).toBe(true);
    expect(validate("program-draft", f.programDraft()).ok).toBe(true);
    expect(validate("course-redraft", f.courseRedraft()).ok).toBe(true);
    expect(validate("program-replan", f.programReplan()).ok).toBe(true);

    const hours = f.programDraft();
    hours.courses[0]!.hours = 41;
    expect(validate("program-draft", hours).ok).toBe(false);

    const oneObjective = f.programDraft();
    oneObjective.courses[0]!.objectives = ["Explain types"];
    expect(validate("program-draft", oneObjective).ok).toBe(false);

    const oneCheck = f.programDraft();
    oneCheck.goal.done_when = ["Only one"];
    expect(validate("program-draft", oneCheck).ok).toBe(false);

    const oneCurriculum = f.programResearch();
    oneCurriculum.curricula = oneCurriculum.curricula.slice(0, 1);
    expect(validate("program-research", oneCurriculum).ok).toBe(false);

    const manyChanges = f.programReplan();
    manyChanges.changes = Array.from({ length: 4 }, () => manyChanges.changes[0]!);
    expect(validate("program-replan", manyChanges).ok).toBe(false);

    const badKind = f.programResearch();
    (badKind.sources[0] as { kind: string }).kind = "podcast";
    expect(validate("program-research", badKind).ok).toBe(false);
  });
});

describe("startsWithObjectiveVerb", () => {
  it("accepts listed verbs in any case and rejects the rest", () => {
    expect(startsWithObjectiveVerb("Explain closures")).toBe(true);
    expect(startsWithObjectiveVerb("  build a service")).toBe(true);
    expect(startsWithObjectiveVerb("Understand closures")).toBe(false);
    expect(startsWithObjectiveVerb("")).toBe(false);
  });
});

describe("checkProgramDraft", () => {
  it("accepts a valid working draft", () => {
    expect(checkProgramDraft(f.programDraft(), f.draftContext)).toEqual([]);
  });

  it("requires exactly one capstone, and last", () => {
    const none = f.programDraft();
    none.courses[4]!.kind = "core";
    expect(checkProgramDraft(none, f.draftContext).join("\n")).toMatch(/exactly one capstone/);

    const early = f.programDraft();
    early.courses[1]!.kind = "capstone";
    expect(checkProgramDraft(early, f.draftContext).join("\n")).toMatch(/exactly one capstone/);
  });

  it("allows prerequisites only backwards", () => {
    const forward = f.programDraft();
    forward.courses[1]!.prerequisites = [3];
    expect(checkProgramDraft(forward, f.draftContext).join("\n")).toMatch(/prerequisite 3/);
    const self = f.programDraft();
    self.courses[1]!.prerequisites = [2];
    expect(checkProgramDraft(self, f.draftContext).join("\n")).toMatch(/prerequisite 2/);
  });

  it("requires unique titles, ignoring case", () => {
    const dup = f.programDraft();
    dup.courses[2]!.title = "TYPES BASICS";
    expect(checkProgramDraft(dup, f.draftContext).join("\n")).toMatch(/repeats an earlier/);
  });

  it("requires verb-first objectives", () => {
    const bad = f.programDraft();
    bad.courses[0]!.objectives = ["Understand types", "Explain annotations"];
    expect(checkProgramDraft(bad, f.draftContext).join("\n")).toMatch(/action verb/);
  });

  it("limits sources to the supplied library ids and research urls", () => {
    const ok = f.programDraft();
    ok.courses[0]!.library_source_ids = ["lib-1"];
    ok.courses[0]!.research_source_urls = ["https://example.org/a"];
    expect(checkProgramDraft(ok, f.draftContext)).toEqual([]);

    const bad = f.programDraft();
    bad.courses[0]!.library_source_ids = ["lib-9"];
    bad.courses[1]!.research_source_urls = ["https://example.org/zzz"];
    const text = checkProgramDraft(bad, f.draftContext).join("\n");
    expect(text).toMatch(/library source 'lib-9'/);
    expect(text).toMatch(/research source https:\/\/example.org\/zzz/);
  });

  it("limits reference urls to the research curricula", () => {
    const bad = f.programDraft();
    bad.reference_urls = ["https://example.org/invented"];
    expect(checkProgramDraft(bad, f.draftContext).join("\n")).toMatch(/not one of the research/);
  });

  it("enforces the course count and hour band by depth", () => {
    const tooFew = f.programDraft();
    tooFew.courses = tooFew.courses.slice(0, 3);
    tooFew.courses[2]!.kind = "capstone";
    tooFew.courses[2]!.prerequisites = [1];
    tooFew.courses.forEach((c) => (c.hours = 13));
    expect(checkProgramDraft(tooFew, f.draftContext).join("\n")).toMatch(/has 5 to 12 courses/);
    expect(checkProgramDraft(tooFew, { ...f.draftContext, depth: "overview" }).join("\n")).toMatch(
      /total hours should be 7 to 13/,
    );

    const heavy = f.programDraft();
    heavy.courses.forEach((c) => (c.hours = 12));
    expect(checkProgramDraft(heavy, f.draftContext).join("\n")).toMatch(
      /total hours should be 28 to 52 .* \(this is 60\)/,
    );
  });

  it("computes the hour band as plus or minus 30 percent", () => {
    expect(draftHoursBand("overview")).toEqual({ min: 7, max: 13 });
    expect(draftHoursBand("working")).toEqual({ min: 28, max: 52 });
    expect(draftHoursBand("deep")).toEqual({ min: 70, max: 130 });
    expect(DRAFT_BUDGET.deep.courses).toEqual([8, 20]);
  });

  it("splits owner-fixable warnings from blocking errors", () => {
    const edited = f.programDraft();
    edited.courses[4]!.kind = "core";
    edited.courses.forEach((c) => (c.hours = 30));
    const analysis = analyzeProgramDraft(edited, f.draftContext);
    expect(analysis.errors).toEqual([]);
    expect(analysis.warnings.join("\n")).toMatch(/capstone/);
    expect(analysis.warnings.join("\n")).toMatch(/total hours/);

    edited.courses[1]!.prerequisites = [4];
    expect(analyzeProgramDraft(edited, f.draftContext).errors.join("\n")).toMatch(/prerequisite 4/);
  });

  it("caps the program at 30 courses", () => {
    const big = f.programDraft();
    big.courses = Array.from({ length: 31 }, (_, i) => f.draftCourse({ title: `C${i}` }));
    expect(analyzeProgramDraft(big, f.draftContext).errors.join("\n")).toMatch(/at most 30/);
  });
});

describe("checkCourseRedraft", () => {
  const ctx = {
    position: 2,
    kind: "core" as const,
    otherTitles: ["Types basics", "Capstone: typed service"],
    libraryIds: ["lib-1"],
    researchUrls: [],
  };

  it("accepts a replacement for the same slot", () => {
    const course = f.draftCourse({ title: "Functions", prerequisites: [1] });
    expect(checkCourseRedraft(course, ctx)).toEqual([]);
  });

  it("rejects a changed kind, a duplicate title, forward prerequisites and bad sources", () => {
    const course = f.draftCourse({
      title: "types basics",
      kind: "capstone",
      prerequisites: [2],
      library_source_ids: ["lib-5"],
      objectives: ["Know types", "Explain types"],
    });
    const text = checkCourseRedraft(course, ctx).join("\n");
    expect(text).toMatch(/must keep kind 'core'/);
    expect(text).toMatch(/repeats the title/);
    expect(text).toMatch(/prerequisite 2/);
    expect(text).toMatch(/library source 'lib-5'/);
    expect(text).toMatch(/action verb/);
  });
});

describe("checkProgramReplan", () => {
  const ctx = {
    courseCount: 5,
    startedCount: 1,
    unstartedCourseIds: ["c2", "c3", "c4", "c5"],
    protectedCourseIds: ["c5"],
    weakConceptNames: ["Generic constraints", "Type narrowing"],
    existingTitles: ["Types basics", "Functions and generics"],
  };
  const insert = () => ({
    op: "insert" as const,
    after_position: 1,
    reason: "Weak on generic constraints",
    course: f.draftCourse({ title: "Generics drill" }),
  });

  it("accepts a valid plan, and an empty one", () => {
    expect(checkProgramReplan({ summary: "ok", changes: [insert()] }, ctx)).toEqual([]);
    expect(checkProgramReplan({ summary: "No changes needed", changes: [] }, ctx)).toEqual([]);
  });

  it("limits edits and removals to unstarted courses", () => {
    const plan = {
      summary: "x",
      changes: [
        { op: "edit" as const, course_id: "c1", reason: "Type narrowing", hours: 6 },
        { op: "remove" as const, course_id: "zz", reason: "Type narrowing" },
      ],
    };
    const text = checkProgramReplan(plan, ctx).join("\n");
    expect(text).toMatch(/'c1', which is not an unstarted course/);
    expect(text).toMatch(/'zz', which is not an unstarted course/);
  });

  it("refuses removing the capstone and changing one course twice", () => {
    const plan = {
      summary: "x",
      changes: [
        { op: "remove" as const, course_id: "c5", reason: "Type narrowing" },
        { op: "edit" as const, course_id: "c5", reason: "Type narrowing", hours: 6 },
      ],
    };
    const text = checkProgramReplan(plan, ctx).join("\n");
    expect(text).toMatch(/must not remove the capstone/);
    expect(text).toMatch(/another change already uses/);
  });

  it("requires after_position at or past the started prefix and within the program", () => {
    const early = { ...insert(), after_position: 0 };
    const late = { ...insert(), after_position: 9 };
    expect(checkProgramReplan({ summary: "x", changes: [early] }, ctx).join("\n")).toMatch(
      /after_position 0/,
    );
    expect(checkProgramReplan({ summary: "x", changes: [late] }, ctx).join("\n")).toMatch(
      /after_position 9/,
    );
  });

  it("requires the per-op fields", () => {
    const plan = {
      summary: "x",
      changes: [
        { op: "insert" as const, reason: "Type narrowing" },
        { op: "edit" as const, course_id: "c2", reason: "Type narrowing" },
        { op: "remove" as const, reason: "Type narrowing" },
      ],
    };
    const text = checkProgramReplan(plan, ctx).join("\n");
    expect(text).toMatch(/change 1 \(insert\) needs a course/);
    expect(text).toMatch(/change 1 \(insert\) needs after_position/);
    expect(text).toMatch(/change 2 \(edit\) must change at least one/);
    expect(text).toMatch(/change 3 \(remove\) needs course_id/);
  });

  it("requires a reason that names a weak concept", () => {
    const plan = { summary: "x", changes: [{ ...insert(), reason: "Seems useful" }] };
    expect(checkProgramReplan(plan, ctx).join("\n")).toMatch(/name at least one weak concept/);
  });

  it("refuses inserted capstones, prerequisites, duplicate titles and non-verb objectives", () => {
    const bad = {
      ...insert(),
      course: f.draftCourse({
        title: "types basics",
        kind: "capstone",
        prerequisites: [1],
        objectives: ["Know it", "Explain it"],
      }),
    };
    const text = checkProgramReplan({ summary: "x", changes: [bad] }, ctx).join("\n");
    expect(text).toMatch(/must be kind 'core'/);
    expect(text).toMatch(/no prerequisites/);
    expect(text).toMatch(/repeats an existing course title/);
    expect(text).toMatch(/action verb/);
  });

  it("refuses growing past 30 courses", () => {
    const text = checkProgramReplan(
      { summary: "x", changes: [insert()] },
      { ...ctx, courseCount: 30 },
    ).join("\n");
    expect(text).toMatch(/pass 30 courses/);
  });
});
