import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LearnHub } from "@/server/services/learn";
import type { LibraryEntry } from "@/server/services/library";

// The Learn page with its services stubbed: proves the tabs and filters come from the URL, the
// Learning list shows programs and standalone topics with their next step and mastery, the empty
// and no-match states, and that the Sources tab covers approved, review and rejected entries.
// Also the ?subject= prefill on /programs/new.

const HUB: LearnHub = {
  items: [
    {
      kind: "program",
      id: "p1",
      title: "FB-JavaScript",
      href: "/programs/p1",
      detail: "4 courses",
      total: 4,
      mastered: 1,
      share: 0.25,
      status: "In progress",
      tone: "busy",
      nextStep: { action: "Read", detail: "Read lesson 2 in Closures", href: "/topics/t9" },
      lastActiveAt: new Date("2026-12-20T10:00:00Z"),
    },
    {
      kind: "topic",
      id: "t1",
      title: "FB-SQL joins",
      href: "/topics/t1",
      detail: "5 modules",
      total: 5,
      mastered: 2,
      share: 0.4,
      status: "In progress",
      tone: "busy",
      nextStep: null,
      lastActiveAt: new Date("2026-12-19T10:00:00Z"),
    },
    {
      kind: "companion",
      id: "p2",
      title: "FB-Companion course",
      href: "/programs/p2",
      detail: "3 sections",
      total: 3,
      mastered: 0,
      share: 0,
      status: "Watching",
      tone: "busy",
      nextStep: null,
      lastActiveAt: new Date("2026-12-18T10:00:00Z"),
      watched: { done: 2, total: 5 },
    },
  ],
  counts: { all: 3, programs: 2, topics: 1 },
  building: [
    {
      topicId: "t2",
      title: "FB-Git internals",
      href: "/topics/t2",
      phase: "ingesting",
      detail: "Reading git-scm.com",
      programTitle: null,
    },
  ],
  suggestions: [
    {
      subject: "web-apis",
      entries: [
        {
          id: "e1",
          title: "FB-Fetch guide",
          url: "https://example.org/fetch",
          domain: "example.org",
          kind: "article",
        },
      ],
    },
  ],
};

const EMPTY_HUB: LearnHub = {
  items: [],
  counts: { all: 0, programs: 0, topics: 0 },
  building: [],
  suggestions: [],
};

const entry = (id: string, title: string, status: LibraryEntry["status"]): LibraryEntry => ({
  id,
  url: `https://example.org/${id}`,
  title,
  kind: "article",
  domain: "example.org",
  subjects: ["javascript"],
  note: null,
  status,
  origin: "starter_pack",
  usedInTopics: 0,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  reviewedAt: null,
});

const LIBRARY: Record<string, LibraryEntry[]> = {
  approved: [entry("a1", "FB-Approved guide", "approved")],
  proposed: [entry("p1", "FB-Proposed tutorial", "proposed")],
  rejected: [entry("r1", "FB-Rejected copy", "rejected")],
};

const hub = vi.hoisted(() => ({ current: null as LearnHub | null }));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("notFound");
  }),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/server/actions/intake", () => ({
  startFromLinkAction: vi.fn(),
  startFromPasteAction: vi.fn(),
  startFromSubjectAction: vi.fn(),
}));
vi.mock("@/server/actions/companion", () => ({
  startCompanionFromUrlAction: vi.fn(),
  setLessonWatchedAction: vi.fn(),
  setSectionWatchedAction: vi.fn(),
}));
vi.mock("@/server/actions/library", () => ({
  addLibrarySourceAction: vi.fn(),
  updateLibrarySourceAction: vi.fn(),
  reviewLibrarySourceAction: vi.fn(),
  archiveLibrarySourceAction: vi.fn(),
  importStarterPackAction: vi.fn(),
  startTopicFromLibraryAction: vi.fn(),
}));
vi.mock("@/server/actions/programs", () => ({ createProgramAction: vi.fn() }));
vi.mock("@/server/services/learn", () => ({
  getLearnHub: vi.fn(async () => hub.current),
}));
vi.mock("@/server/services/library", () => ({
  listLibrary: vi.fn(async (opts: { status?: string } = {}) => LIBRARY[opts.status ?? "approved"]),
  listSubjects: vi.fn(async () => [{ subject: "javascript", count: 1 }]),
  listStarterPacks: vi.fn(async () => [
    { subject: "javascript", label: "FB-JavaScript pack", entryCount: 5, alreadyInLibrary: 0 },
  ]),
}));

const { default: LearnPage } = await import("@/app/learn/page");
const { default: NewProgramPage } = await import("@/app/programs/new/page");

const render = async (params: Record<string, string> = {}) =>
  renderToStaticMarkup(await LearnPage({ searchParams: Promise.resolve(params) }));

/** The tab markup for `label`, from its opening tag to its closing anchor. */
const tab = (html: string, label: string) => {
  const end = html.indexOf(`>${label}`);
  return html.slice(html.lastIndexOf("<a", end), end);
};

beforeEach(() => {
  hub.current = HUB;
});

describe("Learn page: tabs and add box", () => {
  it("opens on the Learning tab with a real tablist and the add box", async () => {
    const html = await render();
    expect(html).toContain('role="tablist"');
    expect(tab(html, "Learning")).toContain('aria-selected="true"');
    expect(tab(html, "Learning")).toContain('aria-controls="learn-panel-learning"');
    expect(tab(html, "Sources")).toContain('aria-selected="false"');
    expect(tab(html, "Sources")).toContain('href="/learn?tab=sources"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain("Add something to learn");
    expect(html).toContain("Add a file");
    // The review count rides on the Sources tab from either tab.
    expect(html).toMatch(/1<span class="sr-only"> to review<\/span>/);
  });

  it("falls back to the defaults for unknown params", async () => {
    const html = await render({ tab: "nope", show: "everything" });
    expect(tab(html, "Learning")).toContain('aria-selected="true"');
    expect(html).toContain("FB-JavaScript");
    expect(html).toContain("FB-SQL joins");
  });
});

describe("Learn page: the Learning tab", () => {
  it("lists programs and topics with next step and mastery, building and suggestions", async () => {
    const html = await render();
    expect(html).toContain('href="/programs/p1"');
    expect(html).toContain('href="/topics/t1"');
    expect(html).toContain("Read lesson 2 in Closures");
    expect(html).toContain('href="/topics/t9"');
    expect(html).toContain("1 of 4 courses done");
    expect(html).toContain("40% mastered");
    expect(html).toContain("Being built");
    expect(html).toContain("Reading git-scm.com");
    expect(html).toContain("Start from your sources");
    expect(html).toContain("FB-Fetch guide");
    expect(html).toContain("web apis");
  });

  it("labels a companion program and shows lessons watched", async () => {
    const html = await render();
    expect(html).toContain(">Companion</span>");
    expect(html).toContain("2 of 5 watched");
    expect(html).toContain('aria-valuenow="40"');
  });

  it("filters by kind from the URL and marks the current chip", async () => {
    const html = await render({ show: "programs" });
    expect(html).toContain("FB-JavaScript");
    expect(html).toContain("FB-Companion course");
    expect(html).not.toContain("FB-SQL joins");
    const programs = html.slice(html.lastIndexOf("<a", html.indexOf(">Programs<span")));
    expect(programs.slice(0, programs.indexOf(">"))).toContain('aria-current="true"');
  });

  it("says Nothing here yet with a link to All when a filter matches nothing", async () => {
    hub.current = { ...HUB, items: [HUB.items[0]!], counts: { all: 1, programs: 1, topics: 0 } };
    const html = await render({ show: "topics" });
    expect(html).toContain("Nothing here yet.");
    expect(html).toMatch(/href="\/learn"[^>]*>Show all/);
  });

  it("points an empty account at the add box and offers starter packs", async () => {
    hub.current = EMPTY_HUB;
    const html = await render();
    expect(html).toContain("Add a course, video, file or subject above");
    expect(html).toContain("FB-JavaScript pack");
    expect(html).not.toContain("Being built");
  });
});

describe("Learn page: the Sources tab", () => {
  it("shows approved sources with subject links that stay on Learn", async () => {
    const html = await render({ tab: "sources" });
    expect(tab(html, "Sources")).toContain('aria-selected="true"');
    expect(html).toContain("FB-Approved guide");
    expect(html).toContain('href="/learn?tab=sources&amp;subject=javascript"');
    expect(html).toMatch(/<form role="search"[^>]*action="\/learn" method="get"/);
    expect(html).toContain('name="tab" value="sources"');
    expect(html).toContain("Starter packs");
    expect(html).not.toContain("/library");
  });

  it("shows the review list under To review", async () => {
    const html = await render({ tab: "sources", status: "proposed" });
    expect(html).toContain("Waiting for your review");
    expect(html).toContain("FB-Proposed tutorial");
    expect(html).not.toContain("FB-Approved guide");
  });

  it("shows rejected entries with a way back", async () => {
    const html = await render({ tab: "sources", status: "rejected" });
    expect(html).toContain("FB-Rejected copy");
    expect(html).toContain("Approve after all");
  });
});

describe("New program page: ?subject= prefill", () => {
  it("prefills the wizard's subject, and the manual form's title that follows it", async () => {
    const html = renderToStaticMarkup(
      await NewProgramPage({ searchParams: Promise.resolve({ subject: "Rust ownership" }) }),
    );
    expect(html).toMatch(/name="subject"[^>]*value="Rust ownership"/);
    const manual = renderToStaticMarkup(
      await NewProgramPage({
        searchParams: Promise.resolve({ subject: "Rust ownership", mode: "manual" }),
      }),
    );
    expect(manual).toMatch(/name="title"[^>]*value="Rust ownership"/);
  });

  it("starts empty without the param", async () => {
    const html = renderToStaticMarkup(await NewProgramPage({ searchParams: Promise.resolve({}) }));
    expect(html).toMatch(/name="subject"[^>]*value=""/);
  });
});
