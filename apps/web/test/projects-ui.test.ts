import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  BriefView,
  ProjectState,
  ProjectSummary,
  ProjectView,
  SubmissionView,
} from "@/lib/project-view";

// The project page in each state (no brief, writing, failed brief, ready brief, in review,
// failed review, Not Yet, Met, an earlier attempt), the verdict pill copy, the wireframe as an
// <img> data URI only, code only through CodeBlock, and the topic page card. Services and actions
// are stubbed: no model call, no GitHub, no database. Made-up data with a PJ- prefix.

const PROGRAM = "11111111-1111-4111-8111-111111111111";
const COURSE = "22222222-2222-4222-8222-222222222222";
const SVG =
  '<svg viewBox="0 0 375 600" xmlns="http://www.w3.org/2000/svg"><text x="20" y="45">PJ-Frame</text></svg>';
const WIREFRAME = `data:image/svg+xml;base64,${Buffer.from(SVG).toString("base64")}`;

const fixture = vi.hoisted(() => ({ view: null as unknown }));
const marked = vi.hoisted(() => [] as string[]);

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("notFound");
  }),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/server/actions/projects", () => ({
  requestProjectBriefAction: vi.fn(),
  retryProjectBriefAction: vi.fn(),
  regenerateProjectBriefAction: vi.fn(),
  submitProjectAction: vi.fn(),
  retrySubmissionAction: vi.fn(),
  markReviewViewedAction: vi.fn(),
}));
vi.mock("@/server/services/projects", () => ({
  getProjectForCourse: vi.fn(async () => {
    if (!fixture.view) throw Object.assign(new Error("missing"), { code: "not_found" });
    return fixture.view;
  }),
  markReviewViewed: vi.fn(async (id: string) => {
    marked.push(id);
  }),
}));

const { default: ProjectPage } =
  await import("@/app/programs/[id]/courses/[courseId]/project/page");
const { ProjectCard } = await import("@/components/projects/project-card");
const { verdictText } = await import("@/components/projects/project-labels");

const BRIEF: BriefView = {
  title: "PJ-Typed todo API",
  pitch: "Build a tiny typed API for a todo list.",
  difficulty: "junior",
  skills: ["TypeScript", "Node"],
  estimatedHours: 3,
  briefMarkdown: "Your challenge is to build a **small** todo API.",
  stories: [
    {
      id: "s1",
      text: "PJ-Add a todo",
      required: true,
      checks: ["POST /todos returns 201"],
      concepts: [],
    },
    {
      id: "s2",
      text: "PJ-List todos",
      required: true,
      checks: ["GET /todos returns a list"],
      concepts: [],
    },
    {
      id: "s3",
      text: "PJ-Filter by done",
      required: false,
      checks: ["?done=true filters"],
      concepts: [],
    },
  ],
  ideasToTestYourself: ["PJ-Add a due date"],
  assets: {
    specMarkdown: "GET /todos returns `[]` at first.",
    sampleData: [{ filename: "todos.json", language: "json", content: '[{"id":1}]' }],
    starterReadmeMarkdown: "# PJ-Todo\n\n- [ ] Add a todo",
    wireframeDataUri: WIREFRAME,
    acceptanceTests: {
      kind: "commands",
      filename: "check.sh",
      language: "bash",
      content: "curl -s localhost:3000/todos",
      run: "bash check.sh",
    },
  },
};

const submission = (over: Partial<SubmissionView> = {}): SubmissionView => ({
  id: "sub-1",
  status: "ready",
  repoUrl: "https://github.com/pj-owner/pj-repo",
  repoOwner: "pj-owner",
  repoName: "pj-repo",
  ref: null,
  commitSha: "abc1234def",
  isPrivate: true,
  liveUrl: null,
  note: null,
  verdict: "not_yet",
  requiredMet: 1,
  requiredTotal: 2,
  review: {
    summary: "PJ-A solid start.",
    stories: [
      {
        storyId: "s1",
        status: "met",
        feedback: "PJ-Adding works.",
        evidence: [
          {
            path: "src/app.ts",
            lineStart: 3,
            lineEnd: 9,
            note: "the POST handler",
            url: "https://github.com/pj-owner/pj-repo/blob/abc1234def/src/app.ts#L3-L9",
          },
        ],
      },
      { storyId: "s2", status: "not_yet", feedback: "PJ-No list route yet.", evidence: [] },
      { storyId: "s3", status: "cannot_tell", feedback: "PJ-Add a test.", evidence: [] },
    ],
    strengths: ["PJ-Clear types"],
    improvements: [
      {
        title: "PJ-Add the list route",
        why: "Story 2 needs it.",
        path: "src/app.ts",
        line: 12,
        url: "https://github.com/pj-owner/pj-repo/blob/abc1234def/src/app.ts#L12",
        suggestionMarkdown: "```ts\napp.get('/todos', list);\n```",
      },
    ],
    nextSteps: ["PJ-Write the list test"],
  },
  manifest: {
    sentCount: 4,
    sentBytes: 4096,
    files: [{ path: "src/app.ts", bytes: 900 }],
    skipped: [{ reason: "secret", count: 1 }],
    redactions: 2,
  },
  error: null,
  viewed: true,
  evidence: { applied: false, concepts: 0, skipped: null },
  createdAt: new Date("2026-12-21T10:00:00Z"),
  updatedAt: new Date("2026-12-21T10:05:00Z"),
  ...over,
});

const view = (over: Partial<ProjectView> = {}): ProjectView => ({
  projectId: "proj-1",
  programId: PROGRAM,
  programTitle: "PJ-Program",
  courseId: COURSE,
  courseTitle: "PJ-Course",
  coursePosition: 2,
  kind: "course",
  briefStatus: "ready",
  briefError: null,
  brief: BRIEF,
  state: "brief-ready",
  metAt: null,
  requiredMet: 0,
  requiredTotal: 2,
  submissions: [],
  inFlight: false,
  canRequest: false,
  canRegenerate: true,
  canSubmit: true,
  unavailableReason: null,
  companionFinal: false,
  ...over,
});

const render = async (v: ProjectView | null, query: Record<string, string> = {}) => {
  fixture.view = v;
  return renderToStaticMarkup(
    await ProjectPage({
      params: Promise.resolve({ id: PROGRAM, courseId: COURSE }),
      searchParams: Promise.resolve(query),
    }),
  );
};

describe("project page: before a brief", () => {
  it("offers Get the project brief with a one-line explanation", async () => {
    const html = await render(
      view({
        brief: null,
        briefStatus: null,
        state: "no-brief",
        canRequest: true,
        canSubmit: false,
      }),
    );
    expect(html).toContain("Get the project brief");
    expect(html).toContain("finishes the course and opens the next one");
    expect(html).not.toContain("Submit for review");
  });

  it("shows the writing state and the failed state with Try again", async () => {
    const writing = await render(
      view({ brief: null, briefStatus: "generating", state: "generating" }),
    );
    expect(writing).toContain("Writing your brief");
    const failed = await render(
      view({ brief: null, briefStatus: "failed", briefError: "PJ-broke", state: "brief-failed" }),
    );
    expect(failed).toContain("PJ-broke");
    expect(failed).toContain("Try again");
  });

  it("says why a locked course has no brief, and offers no press", async () => {
    const html = await render(
      view({
        brief: null,
        briefStatus: null,
        state: "no-brief",
        unavailableReason: "PJ-Finish Course 1 first.",
      }),
    );
    expect(html).toContain("PJ-Finish Course 1 first.");
    expect(html).not.toContain("Get the project brief</button>");
  });
});

describe("project page: a ready brief", () => {
  it("lays out the brief the Frontend Mentor way", async () => {
    const html = await render(view());
    expect(html).toContain("PJ-Typed todo API");
    expect(html).toContain("Junior");
    expect(html).toContain("About 3 h");
    expect(html).toMatch(
      /Your challenge is to build a <\/span><strong[^>]*><span>small<\/span><\/strong>/,
    );
    expect(html).toContain("Your users should be able to:");
    expect(html).toContain("Bonus:");
    expect(html).toContain("PJ-Add a due date");
    for (const tab of ["Spec", "Sample data", "Starter README", "Wireframe", "Acceptance tests"]) {
      expect(html).toContain(`>${tab}</button>`);
    }
    expect(html).toContain("Download todos.json");
    expect(html).toContain("bash check.sh");
    expect(html).toContain("Submit for review");
    expect(html).toContain("Secrets files are never sent.");
    expect(html).toContain("Regenerate brief");
  });

  it("shows the wireframe only as an img data URI", async () => {
    const html = await render(view());
    expect(html).toMatch(
      /<img src="data:image\/svg\+xml;base64,[^"]+" alt="Wireframe: PJ-Typed todo API"/,
    );
    expect(html).not.toContain("PJ-Frame");
    expect(html).not.toContain('<svg viewBox="0 0 375 600"');
  });

  it("renders every piece of code through CodeBlock, never a raw <pre>", async () => {
    const html = await render(view({ submissions: [submission()], state: "not-yet" }));
    const pres = html.match(/<pre/g)?.length ?? 0;
    const blocks = html.match(/data-code-block=""/g)?.length ?? 0;
    expect(blocks).toBeGreaterThan(0);
    expect(pres).toBeLessThanOrEqual(blocks);
  });
});

describe("project page: reviews", () => {
  it("states the verdict pill copy", () => {
    expect(verdictText("met", 2, 2)).toBe("Met: all required stories");
    expect(verdictText("not_yet", 1, 2)).toBe("Not Yet: 1 of 2 required stories met");
  });

  it("shows a Not Yet review story by story with evidence links at the commit", async () => {
    const html = await render(
      view({ submissions: [submission()], state: "not-yet", canRegenerate: false }),
    );
    expect(html).toContain("Not Yet: 1 of 2 required stories met");
    expect(html).toContain("PJ-A solid start.");
    expect(html).toContain("Cannot tell");
    expect(html).toMatch(
      /href="https:\/\/github.com\/pj-owner\/pj-repo\/blob\/abc1234def\/src\/app.ts#L3-L9" target="_blank" rel="noreferrer"/,
    );
    expect(html).toContain("src/app.ts:3-9");
    expect(html).toContain("PJ-Add the list route");
    expect(html).toContain("What was sent: 4 files, 4 KB, 2 values redacted");
    expect(html).toContain("1 secret");
    expect(html).toContain("Improve solution");
    expect(html).toContain("Submit improved solution");
    expect(html).not.toContain("Regenerate brief");
  });

  it("shows a Met review, and marks an unviewed ready review as viewed", async () => {
    marked.length = 0;
    const html = await render(
      view({
        state: "met",
        submissions: [submission({ id: "sub-met", verdict: "met", requiredMet: 2, viewed: false })],
      }),
    );
    expect(html).toContain("Met: all required stories");
    expect(html).toContain("Met. You can still improve it");
    expect(marked).toEqual(["sub-met"]);
  });

  it("shows the review in progress, and the failed review with Try again", async () => {
    const waiting = await render(
      view({
        state: "in-review",
        inFlight: true,
        canSubmit: false,
        submissions: [
          submission({ status: "fetching", verdict: null, review: null, manifest: null }),
        ],
      }),
    );
    expect(waiting).toContain("Copying your repo");
    expect(waiting).toContain("A review is running.");
    const failed = await render(
      view({
        state: "review-failed",
        submissions: [
          submission({ status: "failed", verdict: null, review: null, error: "PJ-gh said no" }),
        ],
      }),
    );
    expect(failed).toContain("PJ-gh said no");
    expect(failed).toContain("Try again");
  });

  it("opens an earlier attempt from ?submission= and lists every attempt", async () => {
    const html = await render(
      view({
        state: "met",
        submissions: [
          submission({ id: "sub-2", verdict: "met", requiredMet: 2 }),
          submission({ id: "sub-1" }),
        ],
      }),
      { submission: "sub-1" },
    );
    expect(html).toContain("An earlier attempt");
    expect(html).toContain("Not Yet: 1 of 2 required stories met");
    expect(html).toContain("Attempt 2");
    expect(html).toContain("Attempt 1");
  });

  it("404s an unknown course or a course from another program", async () => {
    await expect(render(null)).rejects.toThrow("notFound");
    await expect(
      render(view({ programId: "33333333-3333-4333-8333-333333333333" })),
    ).rejects.toThrow("notFound");
  });
});

describe("project page: concepts and mastery evidence", () => {
  const tagged: BriefView = {
    ...BRIEF,
    stories: [
      {
        ...BRIEF.stories[0]!,
        concepts: [{ name: "PJ-Route handlers" }, { name: "PJ-Status codes" }],
      },
      ...BRIEF.stories.slice(1),
    ],
  };

  it("shows an Exercises line of concept names on a tagged story, never the keys", async () => {
    const html = await render(view({ brief: tagged }));
    expect(html).toContain("Exercises");
    expect(html).toContain("PJ-Route handlers");
    expect(html).toContain("PJ-Status codes");
    expect(html).not.toMatch(/>c[12]</);
    expect(html).not.toContain('"c1"');
    expect(html.match(/Exercises/g)).toHaveLength(1);
  });

  it("hides the Exercises line when no story names a concept", async () => {
    expect(await render(view())).not.toContain("Exercises");
  });

  it("says how many concepts a review updated, singular and plural", async () => {
    const reviewed = (evidence: SubmissionView["evidence"]) =>
      render(view({ state: "not-yet", submissions: [submission({ evidence })] }));
    expect(await reviewed({ applied: true, concepts: 3, skipped: null })).toContain(
      "Updated mastery for 3 concepts",
    );
    expect(await reviewed({ applied: true, concepts: 1, skipped: null })).toContain(
      "Updated mastery for 1 concept<",
    );
  });

  it("explains a same-commit review, and says nothing for an older review", async () => {
    const same = await render(
      view({
        state: "not-yet",
        submissions: [
          submission({ evidence: { applied: false, concepts: 0, skipped: "same_commit" } }),
        ],
      }),
    );
    expect(same).toContain("Same commit as an earlier review, so mastery was not updated again");
    const older = await render(view({ state: "not-yet", submissions: [submission()] }));
    expect(older).not.toContain("Updated mastery");
    expect(older).not.toContain("Same commit");
  });
});

describe("project page: a companion final project", () => {
  const final = (over: Partial<ProjectView> = {}) =>
    view({ companionFinal: true, kind: "capstone", coursePosition: 7, ...over });

  it("labels it Final project with the program title, not Course n project", async () => {
    const html = await render(final());
    expect(html).toContain("Final project: PJ-Program");
    expect(html).toContain("Final project</");
    expect(html).not.toContain("Course 7 project");
    expect(html).not.toContain("Capstone project, course 7");
  });

  it("shows the locked state with its reason and no press", async () => {
    const html = await render(
      final({
        brief: null,
        briefStatus: null,
        state: "no-brief",
        canRequest: false,
        canSubmit: false,
        canRegenerate: false,
        unavailableReason: "Start Section 7: PJ-Last section first.",
      }),
    );
    expect(html).toContain("Locked for now");
    expect(html).toContain("Start Section 7: PJ-Last section first.");
    expect(html).not.toContain("Get the project brief</button>");
    expect(html).not.toContain("<button");
  });

  it("never says the project finishes or opens a course", async () => {
    const before = await render(
      final({
        brief: null,
        briefStatus: null,
        state: "no-brief",
        canRequest: true,
        canSubmit: false,
      }),
    );
    const ready = await render(final());
    for (const html of [before, ready]) {
      expect(html).not.toContain("opens the next one");
      expect(html).not.toContain("open the next course");
      expect(html).not.toContain("complete the capstone");
      expect(html).not.toContain("completes the capstone course");
    }
    expect(before).toContain("never locks or completes one");
  });
});

describe("topic page project card", () => {
  const summary = (state: ProjectState, over: Partial<ProjectSummary> = {}): ProjectSummary => ({
    courseId: COURSE,
    programId: PROGRAM,
    kind: "course",
    state,
    title: "PJ-Typed todo API",
    difficulty: "junior",
    requiredMet: 1,
    requiredTotal: 3,
    unviewedReview: false,
    href: `/programs/${PROGRAM}/courses/${COURSE}/project`,
    companionFinal: false,
    lockedReason: null,
    ...over,
  });
  const card = (s: ProjectSummary) =>
    renderToStaticMarkup(createElement(ProjectCard, { summary: s }));

  it("names the kind, the state and links to the project page", () => {
    const html = card(summary("not-yet", { unviewedReview: true }));
    expect(html).toContain("Course project");
    expect(html).toContain("Not Yet");
    expect(html).toContain("1 of 3 required stories met");
    expect(html).toContain("Read your review");
    expect(html).toContain(`href="/programs/${PROGRAM}/courses/${COURSE}/project"`);
  });

  it("marks a capstone and explains a missing brief", () => {
    const html = card(summary("no-brief", { kind: "capstone", title: null, difficulty: null }));
    expect(html).toContain("Capstone project");
    expect(html).toContain("No brief");
    expect(html).toContain("must be Met to finish the course");
  });
});
