import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LessonView } from "@/server/services/lessons";

// The lesson page with its services stubbed: proves model-written inline markdown in the title,
// headings, objectives and "clear on" points renders through the safe inline renderer.

const LESSON: LessonView = {
  id: "l2",
  position: 2,
  title: "Naming with `let` <script>alert(1)</script>",
  minutes: 7,
  read: false,
  conceptNames: ["Identifiers"],
  objectives: [
    "explain why `früh` and `Früh` are different identifiers",
    "use **Unicode** letters",
  ],
  sections: [
    {
      heading: "Breaking up the */ pattern in `code`",
      markdown: "Body text.",
      citations: [],
      beyondSource: false,
    },
  ],
  clearOn: ["`temp99` is valid, but `99temp` is not.", "<script>alert(2)</script> stays text"],
  count: 3,
  prev: { position: 1, title: "Writing `//` comments" },
  next: { position: 3, title: "See [docs](https://example.org) for `null`" },
};

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("notFound");
  }),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/server/actions/lessons", () => ({
  ensureLessonsAction: vi.fn(),
  retryLessonsAction: vi.fn(),
  markLessonReadAction: vi.fn(),
}));
vi.mock("@/server/services/topics", () => ({
  getTopic: vi.fn(async () => ({ id: "t", title: "Topic" })),
}));
vi.mock("@/server/services/lessons", () => ({ getLesson: vi.fn(async () => LESSON) }));
vi.mock("@/server/services/module-progress", () => ({
  getTopicIdForModule: vi.fn(async () => "t"),
}));
vi.mock("@/server/services/assessments", () => ({
  getModuleProgress: vi.fn(async () => ({ module: { position: 1, title: "Module one" } })),
}));
vi.mock("@/server/services/sources", () => ({ listSources: vi.fn(async () => []) }));
vi.mock("@/components/topic/topic-trail", () => ({
  topicTrail: vi.fn(async () => [{ label: "Topic", href: "/topics/t" }]),
}));

const { default: LessonPage, generateMetadata } =
  await import("@/app/topics/[id]/modules/[moduleId]/lessons/[position]/page");

const props = { params: Promise.resolve({ id: "t", moduleId: "m", position: "2" }) };
const render = async () => renderToStaticMarkup(await LessonPage(props));
/** The markup between an element's id and the end of its section. */
const region = (html: string, id: string) => {
  const start = html.indexOf(`id="${id}"`);
  return html.slice(start, html.indexOf("</section>", start));
};

describe("lesson page: inline markdown in model-written text", () => {
  it("renders code spans and strong in the objectives", async () => {
    const objectives = region(await render(), "objectives-heading");
    expect(objectives).toMatch(/<code[^>]*>früh<\/code>/);
    expect(objectives).toMatch(/<code[^>]*>Früh<\/code>/);
    expect(objectives).toMatch(/<strong[^>]*>(<span>)?Unicode/);
    expect(objectives).not.toContain("`");
  });

  it("renders code spans in the clear-on points and keeps raw HTML literal", async () => {
    const clearOn = region(await render(), "clear-on-heading");
    expect(clearOn).toMatch(/<code[^>]*>99temp<\/code>/);
    expect(clearOn).not.toContain("`");
    expect(clearOn).not.toMatch(/<script/);
    expect(clearOn).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
  });

  it("renders code in the title and headings, leaving a lone asterisk as text", async () => {
    const html = await render();
    expect(html).toMatch(/<h1[^>]*>.*<code[^>]*>let<\/code>.*&lt;script&gt;.*<\/h1>/s);
    expect(html).not.toMatch(/<script/);
    expect(html).toMatch(/Breaking up the \*\/ pattern in <\/span><code[^>]*>code<\/code>/);
  });

  it("never nests a link inside the Previous and Next links", async () => {
    const nav = (await render()).split('aria-label="Lessons in this module"')[1] ?? "";
    expect(nav).toMatch(/<code[^>]*>\/\/<\/code>/);
    expect(nav).toMatch(/<code[^>]*>null<\/code>/);
    expect(nav).not.toContain("https://example.org");
    expect(nav.match(/<a /g)).toHaveLength(2);
  });

  it("gives the document title plain words, without backticks", async () => {
    const meta = await generateMetadata(props);
    expect(meta.title).toBe("Naming with let <script>alert(1)</script>");
  });
});
