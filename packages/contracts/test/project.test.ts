import { describe, expect, it } from "vitest";
import {
  PROJECT_LIMITS,
  allowedDifficulties,
  checkProjectBrief,
  checkProjectReview,
  isSafeWireframeSvg,
  maxProjectHours,
  projectBriefNotes,
  validate,
} from "../src/index.js";
import * as f from "./fixtures";

const course = { kind: "course", depth: "working", courseHours: 8 } as const;
const capstone = { kind: "capstone", depth: "working", courseHours: 8 } as const;
const reviewCtx = { storyIds: ["s1", "s2", "s3", "s4"], files: f.reviewFiles };
const clone = <T>(v: T): T => structuredClone(v);

describe("schemas", () => {
  it("accept the fixtures and reject out-of-range values", () => {
    expect(validate("project-brief", f.projectBrief()).ok).toBe(true);
    expect(validate("project-review", f.projectReview()).ok).toBe(true);

    const hours = f.projectBrief();
    hours.estimated_hours = 41;
    expect(validate("project-brief", hours).ok).toBe(false);

    const badId = f.projectBrief();
    badId.user_stories[0]!.id = "story-1";
    expect(validate("project-brief", badId).ok).toBe(false);

    const noChecks = f.projectBrief();
    noChecks.user_stories[0]!.checks = [];
    expect(validate("project-brief", noChecks).ok).toBe(false);

    const status = f.projectReview();
    (status.stories[0] as { status: string }).status = "maybe";
    expect(validate("project-review", status).ok).toBe(false);
  });
});

describe("isSafeWireframeSvg", () => {
  it("accepts plain shapes and text", () => {
    expect(isSafeWireframeSvg(f.WIREFRAME)).toBe(true);
  });

  it("accepts the five plain XML entities", () => {
    expect(
      isSafeWireframeSvg(
        '<svg viewBox="0 0 10 10"><text>a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;</text></svg>',
      ),
    ).toBe(true);
  });

  const wrap = (inner: string) => `<svg viewBox="0 0 10 10">${inner}</svg>`;
  it.each([
    ["script", wrap("<script>alert(1)</script>")],
    ["foreignObject", wrap("<foreignObject><div/></foreignObject>")],
    ["event handler", wrap('<rect onclick="x()"/>')],
    ["href", wrap('<a href="https://x.test"><rect/></a>')],
    ["xlink", wrap('<use xlink:href="#a"/>')],
    ["url()", wrap('<rect fill="url(#g)"/>')],
    ["@import", wrap("<defs>@import 'x'</defs>")],
    ["image", wrap('<image width="1"/>')],
    ["style", wrap("<style>a{}</style>")],
    ["use", wrap("<use/>")],
    ["entity-encoded url", wrap('<rect fill="&#117;rl(#a)"/>')],
    ["entity-encoded attribute name", wrap('<animate attributeName="h&#114;ef" to="x"/>')],
    ["named entity", wrap("<text>&eacute;</text>")],
    ["set element", wrap('<set attributeName="fill" to="red"/>')],
    ["animate element", wrap('<animate attributeName="x" to="5"/>')],
    ["animateTransform", wrap('<animateTransform attributeName="transform"/>')],
    ["doctype", `<!DOCTYPE svg>${wrap("<rect/>")}`],
    ["not svg", "<div>hi</div>"],
    ["empty", ""],
    ["trailing junk", `${wrap("<rect/>")}<p>x</p>`],
    ["too long", wrap(`<text>${"a".repeat(PROJECT_LIMITS.wireframeMaxChars)}</text>`)],
  ])("rejects %s", (_name, svg) => {
    expect(isSafeWireframeSvg(svg)).toBe(false);
  });
});

describe("allowedDifficulties and maxProjectHours", () => {
  it("fit the plan", () => {
    expect(allowedDifficulties("course", "deep")).toEqual(["newbie", "junior"]);
    expect(allowedDifficulties("capstone", "overview")).toEqual(["junior"]);
    expect(allowedDifficulties("capstone", "working")).toEqual(["intermediate"]);
    expect(allowedDifficulties("capstone", "deep")).toEqual(["advanced", "guru"]);
    expect(maxProjectHours("course", 8)).toBe(3);
    expect(maxProjectHours("course", 1)).toBe(1);
    expect(maxProjectHours("capstone", 8)).toBe(8);
  });
});

describe("checkProjectBrief", () => {
  const ok = () => {
    const b = f.projectBrief();
    b.estimated_hours = 2;
    return b;
  };

  it("accepts a valid course project", () => {
    expect(checkProjectBrief(ok(), course)).toEqual([]);
  });

  it("checks story counts for each kind", () => {
    expect(checkProjectBrief(ok(), capstone).join(" ")).toMatch(/6 to 10 required stories/);
    const few = ok();
    few.user_stories = few.user_stories.slice(1);
    expect(checkProjectBrief(few, course).join(" ")).toMatch(/3 to 6 required stories/);
    const noBonus = ok();
    noBonus.user_stories = noBonus.user_stories.filter((s) => s.required);
    expect(checkProjectBrief(noBonus, course).join(" ")).toMatch(/1 to 3 Bonus stories/);
  });

  it("rejects repeated story ids", () => {
    const b = ok();
    b.user_stories[1]!.id = "s1";
    expect(checkProjectBrief(b, course).join(" ")).toMatch(/s1 is used twice/);
  });

  it("checks difficulty and hours", () => {
    const hard = ok();
    hard.difficulty = "advanced";
    expect(checkProjectBrief(hard, course).join(" ")).toMatch(/does not fit a course project/);
    const long = ok();
    long.estimated_hours = 4;
    expect(checkProjectBrief(long, course).join(" ")).toMatch(/more than the 3 hours/);
    expect(checkProjectBrief(long, { ...course, courseHours: null })).toEqual([]);
  });

  it("checks file names", () => {
    const b = ok();
    b.assets.sample_data[0]!.filename = "../etc/passwd";
    b.assets.acceptance_tests.filename = "dir/check.sh";
    const text = checkProjectBrief(b, course).join(" ");
    expect(text).toMatch(/sample data filename/);
    expect(text).toMatch(/acceptance tests filename/);
    const many = ok();
    many.assets.sample_data = ["a.json", "b.json", "c.json", "d.json"].map((filename) => ({
      filename,
      language: "json",
      content: "{}",
    }));
    expect(checkProjectBrief(many, course).join(" ")).toMatch(/at most 3 sample data files/);
    const dup = ok();
    dup.assets.sample_data.push({ ...dup.assets.sample_data[0]! });
    expect(checkProjectBrief(dup, course).join(" ")).toMatch(/used twice/);
  });

  it("checks the wireframe", () => {
    const b = ok();
    b.assets.wireframe_svg = f.WIREFRAME;
    expect(checkProjectBrief(b, course)).toEqual([]);
    b.assets.wireframe_svg = "<svg><script>x</script></svg>";
    expect(checkProjectBrief(b, course).join(" ")).toMatch(/wireframe_svg is not safe/);
  });

  it("rejects em and en dashes anywhere", () => {
    const b = ok();
    b.pitch = `A pitch ${String.fromCharCode(0x2014)} with a dash`;
    b.assets.spec_markdown = `one ${String.fromCharCode(0x2013)} two`;
    const text = checkProjectBrief(b, course).join(" ");
    expect(text).toMatch(/\$\.pitch/);
    expect(text).toMatch(/\$\.assets\.spec_markdown/);
  });
});

describe("checkProjectReview", () => {
  it("accepts a valid review", () => {
    expect(checkProjectReview(f.projectReview(), reviewCtx)).toEqual([]);
  });

  it("needs exactly one result per story", () => {
    const missing = f.projectReview();
    missing.stories.pop();
    expect(checkProjectReview(missing, reviewCtx).join(" ")).toMatch(/story s4 has no result/);
    const extra = f.projectReview();
    extra.stories[0]!.story_id = "s9";
    const text = checkProjectReview(extra, reviewCtx).join(" ");
    expect(text).toMatch(/story s9 is not in the brief/);
    expect(text).toMatch(/story s1 has no result/);
    const twice = clone(f.projectReview());
    twice.stories[1]!.story_id = "s1";
    expect(checkProjectReview(twice, reviewCtx).join(" ")).toMatch(/reviewed twice/);
  });

  it("needs evidence for met, inside the bundle", () => {
    const none = f.projectReview();
    none.stories[0]!.evidence = [];
    expect(checkProjectReview(none, reviewCtx).join(" ")).toMatch(/met but cites no evidence/);
    const partly = f.projectReview();
    partly.stories[0] = { ...partly.stories[0]!, status: "partly", evidence: [] };
    expect(checkProjectReview(partly, reviewCtx)).toEqual([]);

    const badPath = f.projectReview();
    badPath.stories[0]!.evidence[0]!.path = "src/ghost.ts";
    expect(checkProjectReview(badPath, reviewCtx).join(" ")).toMatch(/not one of the files/);
    const badLines = f.projectReview();
    badLines.stories[0]!.evidence[0]!.line_end = 41;
    expect(checkProjectReview(badLines, reviewCtx).join(" ")).toMatch(
      /outside the file \(1 to 40\)/,
    );
    const backwards = f.projectReview();
    backwards.stories[0]!.evidence[0] = {
      ...backwards.stories[0]!.evidence[0]!,
      line_start: 9,
      line_end: 4,
    };
    expect(checkProjectReview(backwards, reviewCtx).join(" ")).toMatch(/outside the file/);
  });

  it("checks improvement paths and lines", () => {
    const ghost = f.projectReview();
    ghost.improvements[0]!.path = "nope.ts";
    expect(checkProjectReview(ghost, reviewCtx).join(" ")).toMatch(/not a file you were given/);
    const far = f.projectReview();
    far.improvements[0]!.line = 99;
    expect(checkProjectReview(far, reviewCtx).join(" ")).toMatch(/is outside src\/app.ts/);
    const general = f.projectReview();
    general.improvements[0] = { ...general.improvements[0]!, path: "", line: 0 };
    expect(checkProjectReview(general, reviewCtx)).toEqual([]);
  });

  it("rejects dashes", () => {
    const r = f.projectReview();
    r.summary = `Nice ${String.fromCharCode(0x2014)} work`;
    expect(checkProjectReview(r, reviewCtx).join(" ")).toMatch(/\$\.summary/);
  });
});

describe("concept tags on stories", () => {
  const tagged = () => {
    const b = f.projectBrief();
    b.estimated_hours = 2;
    b.user_stories.forEach((story, i) => {
      story.concepts = [`c${(i % 3) + 1}`];
    });
    return b;
  };
  const keys = ["c1", "c2", "c3"];

  it("accepts tags that were offered", () => {
    expect(validate("project-brief", tagged()).ok).toBe(true);
    expect(checkProjectBrief(tagged(), { ...course, conceptKeys: keys })).toEqual([]);
  });

  it("rejects an unknown key", () => {
    const b = tagged();
    b.user_stories[0]!.concepts = ["c9"];
    expect(checkProjectBrief(b, { ...course, conceptKeys: keys }).join(" ")).toMatch(
      /story s1 names concept c9, which is not one of: c1, c2, c3/,
    );
  });

  it("rejects more than three tags and malformed keys at the schema", () => {
    const many = tagged();
    many.user_stories[0]!.concepts = ["c1", "c2", "c3", "c4"];
    expect(validate("project-brief", many).ok).toBe(false);
    expect(
      checkProjectBrief(many, { ...course, conceptKeys: ["c1", "c2", "c3", "c4"] }).join(" "),
    ).toMatch(/names 4 concepts; at most 3/);

    const bad = tagged();
    bad.user_stories[0]!.concepts = ["concept-1"];
    expect(validate("project-brief", bad).ok).toBe(false);
    const repeated = tagged();
    repeated.user_stories[0]!.concepts = ["c1", "c1"];
    expect(validate("project-brief", repeated).ok).toBe(false);
  });

  it("treats any tag as an error when no keys were offered", () => {
    expect(checkProjectBrief(tagged(), course).join(" ")).toMatch(/no concepts were offered/);
    expect(checkProjectBrief(tagged(), { ...course, conceptKeys: [] }).join(" ")).toMatch(
      /no concepts were offered/,
    );
    const none = f.projectBrief();
    none.estimated_hours = 2;
    expect(checkProjectBrief(none, { ...course, conceptKeys: [] })).toEqual([]);
  });

  it("notes an untagged required story without failing the brief", () => {
    const b = tagged();
    b.user_stories[1]!.concepts = undefined;
    expect(checkProjectBrief(b, { ...course, conceptKeys: keys })).toEqual([]);
    const notes = projectBriefNotes(b, keys);
    expect(notes).toEqual(["required story s2 has no concept tag, so it adds no mastery evidence"]);
    expect(projectBriefNotes(b, [])).toEqual([]);
    const bonusOnly = tagged();
    for (const story of bonusOnly.user_stories) if (!story.required) story.concepts = [];
    expect(projectBriefNotes(bonusOnly, keys)).toEqual([]);
  });
});
