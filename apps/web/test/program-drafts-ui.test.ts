import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DraftCourse, ProgramDraft } from "contracts/types";
import type { DraftSourceView, DraftView } from "@/server/services/program-drafts";
import type { LibraryEntry } from "@/server/services/library";

// The drafts UI: the pure edit helpers (prerequisites follow their courses), the live plan notes,
// the /programs/new wizard steps and Edit by hand, the draft page's running, failed and review
// states, and the start-course picker's planned sources. Services and actions are stubbed; no
// model call, no database. Made-up data with an FB- prefix.

const fixture = vi.hoisted(() => ({ view: null as unknown }));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("notFound");
  }),
  redirect: vi.fn((href: string) => {
    throw new Error(`redirect:${href}`);
  }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/server/actions/program-drafts", () => ({
  createDraftAction: vi.fn(),
  saveDraftEditsAction: vi.fn(),
  redraftCourseAction: vi.fn(),
  retryDraftAction: vi.fn(),
  discardDraftAction: vi.fn(),
  acceptDraftAction: vi.fn(),
}));
vi.mock("@/server/actions/programs", () => ({
  createProgramAction: vi.fn(),
  startCourseAction: vi.fn(),
}));
vi.mock("@/server/actions/library", () => ({ reviewLibrarySourceAction: vi.fn() }));
vi.mock("@/server/services/library", () => ({
  listSubjects: vi.fn(async () => [{ subject: "fb-drafts", count: 1 }]),
}));
vi.mock("@/server/services/program-drafts", () => ({
  getDraft: vi.fn(async () => {
    if (!fixture.view) throw Object.assign(new Error("missing"), { code: "not_found" });
    return fixture.view;
  }),
}));

const { addCourse, buildsOnLabel, cleanDraft, moveCourse, removeCourse, totalHours } =
  await import("@/components/programs/draft-edit");
const { liveWarnings } = await import("@/components/programs/draft-review");
const { draftStages } = await import("@/components/programs/draft-progress");
const { StartCourseDialog } = await import("@/components/programs/start-course-dialog");
const { default: NewProgramPage } = await import("@/app/programs/new/page");
const { default: DraftPage } = await import("@/app/programs/drafts/[id]/page");

const course = (n: number, over: Partial<DraftCourse> = {}): DraftCourse => ({
  title: `FB-Course ${n}`,
  goal: `Build piece ${n}.`,
  objectives: [`Explain idea ${n}`, `Build part ${n}`],
  hours: 8,
  prerequisites: [],
  kind: "core",
  why_here: `Because ${n}.`,
  library_source_ids: [],
  research_source_urls: [],
  ...over,
});

const DRAFT: ProgramDraft = {
  title: "FB-Drafted",
  goal: { statement: "Ship a typed CLI.", done_when: ["Write the types", "Debug a build"] },
  rationale: "Basics, then tools, then a capstone.",
  courses: [
    course(1, { library_source_ids: ["lib-1"] }),
    course(2, {
      prerequisites: [1],
      objectives: ["Explain generics", "Understanding of narrowing"],
    }),
    course(3, {
      prerequisites: [1, 2],
      research_source_urls: ["https://fb.example/research"],
    }),
    course(4, { prerequisites: [3], kind: "capstone", title: "FB-Capstone" }),
  ],
  reference_urls: [],
};

const BUDGET: DraftView["budget"] = {
  targetHours: 40,
  minHours: 28,
  maxHours: 52,
  minCourses: 5,
  maxCourses: 12,
};

const source = (over: Partial<DraftSourceView>): DraftSourceView => ({
  id: "lib-1",
  title: "FB-Handbook",
  url: "https://fb.example/handbook",
  domain: "fb.example",
  kind: "article",
  status: "approved",
  origin: "owner",
  ...over,
});

const view = (over: Partial<DraftView> = {}): DraftView => ({
  id: "11111111-1111-4111-8111-111111111111",
  subject: "fb-drafts",
  depth: "working",
  intake: { hoursPerWeek: 4 },
  researchEnabled: true,
  status: "ready",
  stageLabel: null,
  error: null,
  createdAt: new Date("2026-12-21T10:00:00Z"),
  updatedAt: new Date("2026-12-21T10:05:00Z"),
  draft: DRAFT,
  researchSummary: "FB-Summary of curricula.",
  references: [{ title: "FB-Curriculum", url: "https://fb.example/curriculum", why: "Order." }],
  warnings: ["FB-warning from the server"],
  errors: [],
  budget: BUDGET,
  totalHours: 32,
  weeks: 8,
  courseSources: [
    { library: [source({})], research: [] },
    { library: [], research: [] },
    {
      library: [],
      research: [
        source({
          id: "res-1",
          title: "FB-Research find",
          url: "https://fb.example/research",
          status: "proposed",
          origin: "research",
        }),
      ],
    },
    { library: [], research: [] },
  ],
  availableLibrary: [source({}), source({ id: "lib-2", title: "FB-Extra" })],
  redrafts: [],
  acceptedProgramId: null,
  ...over,
});

const renderDraft = async (v: DraftView | null, id = "11111111-1111-4111-8111-111111111111") => {
  fixture.view = v;
  return renderToStaticMarkup(await DraftPage({ params: Promise.resolve({ id }) }));
};

describe("draft edits keep prerequisites pointing at the same courses", () => {
  it("moving a course renumbers and drops prerequisites that would point forward", () => {
    const moved = moveCourse(DRAFT, 1, 2); // course 2 goes after course 3
    expect(moved.courses.map((c) => c.title)).toEqual([
      "FB-Course 1",
      "FB-Course 3",
      "FB-Course 2",
      "FB-Capstone",
    ]);
    expect(moved.courses.map((c) => c.prerequisites)).toEqual([[], [1], [1], [2]]);
  });

  it("removing a course drops it from later prerequisites and renumbers the rest", () => {
    const removed = removeCourse(DRAFT, 0);
    expect(removed.courses.map((c) => c.prerequisites)).toEqual([[], [1], [2]]);
  });

  it("adds a blank course before a closing capstone", () => {
    const { draft, index } = addCourse(DRAFT);
    expect(index).toBe(3);
    expect(draft.courses.at(-1)?.kind).toBe("capstone");
    expect(draft.courses.at(-1)?.prerequisites).toEqual([3]);
    expect(draft.courses[3]?.title).toBe("");
  });

  it("cleans text and empty items, totals hours, labels prerequisites", () => {
    const messy = {
      ...DRAFT,
      title: "  FB-Drafted  ",
      courses: [course(1, { objectives: [" Explain a ", "", "Build b"] })],
    };
    const clean = cleanDraft(messy);
    expect(clean.title).toBe("FB-Drafted");
    expect(clean.courses[0]?.objectives).toEqual(["Explain a", "Build b"]);
    expect(totalHours(DRAFT)).toBe(32);
    expect(buildsOnLabel([2, 3])).toBe("Builds on 2, 3");
    expect(buildsOnLabel([])).toBeNull();
  });
});

describe("live plan notes", () => {
  it("names a course count and hours outside the depth's budget, never blocking", () => {
    const small = { ...DRAFT, courses: DRAFT.courses.map((c) => ({ ...c, hours: 2 })) };
    const notes = liveWarnings(small, BUDGET);
    expect(notes.join(" ")).toContain("5 to 12 courses; the plan has 4");
    expect(notes.join(" ")).toContain("About 8 h in all");
    expect(liveWarnings(DRAFT, BUDGET).join(" ")).not.toContain("h in all");
  });

  it("asks for a capstone when there is none", () => {
    const none = { ...DRAFT, courses: DRAFT.courses.map((c) => ({ ...c, kind: "core" as const })) };
    expect(liveWarnings(none, BUDGET).join(" ")).toContain("No capstone");
  });

  it("lists research as a stage only when it was asked for", () => {
    expect(draftStages(true).map((s) => s.key)).toEqual(["queued", "researching", "drafting"]);
    expect(draftStages(false).map((s) => s.key)).toEqual(["queued", "drafting"]);
  });
});

describe("/programs/new wizard", () => {
  const render = async (params: Record<string, string>) =>
    renderToStaticMarkup(await NewProgramPage({ searchParams: Promise.resolve(params) }));

  it("starts at step 1 with subject and depth, as a GET form to step 2", async () => {
    const html = await render({});
    expect(html).toContain("Step 1 of 2");
    expect(html).toMatch(/action="\/programs\/new" method="get"/);
    expect(html).toMatch(/name="step" value="2"/);
    expect(html).toContain("Edit by hand");
  });

  it("step 2 asks the three questions, research on and the pace default", async () => {
    const html = await render({ subject: "FB Rust", depth: "deep", step: "2" });
    expect(html).toContain("Step 2 of 2");
    expect(html).toContain("What do you already know about FB Rust?");
    expect(html).toMatch(/name="depth" value="deep"/);
    expect(html).toMatch(/name="hoursPerWeek"[^>]*value="3"/);
    expect(html).toMatch(/name="research" checked=""/);
    expect(html).toContain("Draft my program");
    expect(html).toContain("Skip the questions");
  });

  it("step 2 without a subject falls back to step 1", async () => {
    expect(await render({ step: "2" })).toContain("Step 1 of 2");
  });

  it("Edit by hand shows the manual form and keeps the subject", async () => {
    const html = await render({ subject: "FB Rust", mode: "manual" });
    expect(html).not.toContain("Step 1 of 2");
    expect(html).toMatch(/name="title"[^>]*value="FB Rust"/);
    expect(html).toContain("Let Claude draft it");
  });
});

describe("draft page", () => {
  it("shows the stage and what was asked while drafting", async () => {
    const html = await renderDraft(
      view({ status: "researching", stageLabel: "Researching current curricula", draft: null }),
    );
    expect(html).toContain("Researching current curricula");
    expect(html).toContain("4 h a week");
    expect(html).not.toContain("Save edits");
  });

  it("shows the error with Try again and Edit by hand when it failed", async () => {
    const html = await renderDraft(
      view({ status: "failed", error: "FB-the checks failed twice", draft: null }),
    );
    expect(html).toContain("FB-the checks failed twice");
    expect(html).toContain("Try again");
    expect(html).toMatch(
      /href="\/programs\/new\?subject=fb-drafts&amp;depth=working&amp;mode=manual"/,
    );
  });

  it("reviews a ready draft: goal, order, capstone, notes and sources", async () => {
    const html = await renderDraft(view());
    expect(html).toContain("Ship a typed CLI.");
    expect(html).toContain("Builds on 1, 2");
    expect(html).toContain("Capstone");
    expect(html).toContain("4 courses, about 32 h, about 8 weeks at your pace");
    expect(html).toContain("Start with an action verb");
    expect(html).toContain("FB-warning from the server");
    expect(html).toContain("FB-Curriculum");
    expect(html).toMatch(/aria-label="Approve FB-Research find"/);
    expect(html).toMatch(/aria-label="Use FB-Handbook in course 1"[^>]*checked=""/);
    expect(html).toContain("Create program");
  });

  it("blocks Create program on errors and pauses editing while a redraft runs", async () => {
    const html = await renderDraft(
      view({ errors: ["FB-forward prerequisite"], redrafts: [{ index: 1, status: "running" }] }),
    );
    expect(html).toContain("Fix these before creating the program");
    expect(html).toContain("Editing is paused");
    expect(html).toContain("Redrafting this course");
    expect(html).toMatch(/<textarea[^>]*id="draft-title"[^>]*disabled=""/);
  });

  it("goes to the program once accepted, and 404s a bad id", async () => {
    await expect(
      renderDraft(view({ status: "accepted", acceptedProgramId: "p-fb" })),
    ).rejects.toThrow("redirect:/programs/p-fb");
    await expect(renderDraft(null, "not-a-uuid")).rejects.toThrow("notFound");
    await expect(renderDraft(null)).rejects.toThrow("notFound");
  });
});

describe("start-course picker: planned sources", () => {
  const entry = (id: string, title: string): LibraryEntry =>
    ({
      id,
      title,
      url: `https://fb.example/${id}`,
      subjects: ["fb-drafts"],
      kind: "article",
    }) as LibraryEntry;

  it("preselects planned sources that are approved and counts the others", () => {
    const html = renderToStaticMarkup(
      createElement(StartCourseDialog, {
        course: { id: "c1", position: 1, title: "FB-Course", plannedSourceIds: ["a", "gone"] },
        subject: "fb-drafts",
        entries: [entry("a", "FB-Planned"), entry("b", "FB-Other")],
        onClose: () => {},
      }),
    );
    expect(html).toContain("Planned for this course");
    expect(html).toContain("1 planned source is not approved yet.");
    expect(html).toContain("Approve in Sources to use");
    expect(html).toMatch(/name="librarySourceIds" value="a"/);
    expect(html).not.toMatch(/name="librarySourceIds" value="b"/);
    expect(html).toContain("Start with 1 source");
  });
});
