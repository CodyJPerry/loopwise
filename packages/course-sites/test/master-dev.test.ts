import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  ADAPTERS,
  MAX_LESSONS,
  MAX_SECTIONS,
  OutlineParseError,
  adapterForUrl,
  masterDevAdapter,
} from "../src/index.ts";

const COURSE = "https://master.dev/courses/widget-basics/";
const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");
const dom = (html: string) => new JSDOM(html).window.document;
const synthetic = () => dom(fixture("master-dev-course.html"));

describe("matchCourseUrl", () => {
  it.each([
    ["https://master.dev/courses/widget-basics/"],
    ["https://master.dev/courses/widget-basics"],
    ["http://www.master.dev/courses/Widget-Basics/?x=1#top"],
    ["https://master.dev/courses/widget-basics/hello-widgets/"],
    ["  https://master.dev/courses/widget-basics/hello-widgets  "],
  ])("resolves %s to the course", (url) => {
    expect(masterDevAdapter.matchCourseUrl(url)).toEqual({ courseUrl: COURSE });
  });

  it.each([
    ["https://master.dev/"],
    ["https://master.dev/courses/"],
    ["https://master.dev/topics/ai/"],
    ["https://master.dev/courses/a/b/c/"],
    ["https://master.dev/courses/bad slug/"],
    ["https://evil.example/courses/widget-basics/"],
    ["https://master.dev.evil.example/courses/widget-basics/"],
    ["ftp://master.dev/courses/widget-basics/"],
    ["not a url"],
    [""],
  ])("refuses %j", (url) => {
    expect(masterDevAdapter.matchCourseUrl(url)).toBeNull();
  });

  it("is found through adapterForUrl and only for master.dev", () => {
    expect(ADAPTERS).toHaveLength(1);
    expect(adapterForUrl(COURSE)).toBe(masterDevAdapter);
    expect(adapterForUrl("https://example.com/courses/x/")).toBeNull();
  });
});

describe("parseOutline on the synthetic fixture", () => {
  const outline = masterDevAdapter.parseOutline(synthetic(), COURSE);

  it("reads the course facts from JSON-LD and the page", () => {
    expect(outline).toMatchObject({
      site: "master-dev",
      courseUrl: COURSE,
      title: "Widget Basics, v1",
      instructor: "Pat Example",
      subjectHint: "widgets",
      totalSeconds: 1 * 3600 + 24 * 60 + 59 + 0,
    });
  });

  it("finds three sections with 2, 4 and 1 lessons, dropping the off-origin link", () => {
    expect(outline.sections.map((s) => [s.title, s.durationSeconds, s.lessons.length])).toEqual(
      [
        ["First Steps", 600, 2],
        ["Widgets in Practice", 3000, 3],
        ["Wrapping Up", 1500, 1],
      ].map(([t, d, n]) => [t, d, n]),
    );
  });

  it("keeps exact titles, canonical URLs, course-relative seconds and descriptions", () => {
    const [first, second] = outline.sections[0]!.lessons;
    expect(first).toEqual({
      title: "Hello Widgets",
      url: `${COURSE}hello-widgets/`,
      startSeconds: 0,
      endSeconds: 299,
      description: "Pat introduces what a widget is and why it matters.",
    });
    // Whitespace inside a title is collapsed.
    expect(second?.title).toBe("Making a Widget");
    expect(second?.startSeconds).toBe(300);
  });

  it("leaves the description out for a lesson that has none", () => {
    const testing = outline.sections[1]!.lessons.find((l) => l.title === "Testing Widgets");
    expect(testing).toBeDefined();
    expect(testing).not.toHaveProperty("description");
  });

  it("has six lessons in order, none off-origin", () => {
    const lessons = outline.sections.flatMap((s) => s.lessons);
    expect(lessons.map((l) => l.title)).toEqual([
      "Hello Widgets",
      "Making a Widget",
      "Composing Widgets",
      "Testing Widgets",
      "Packaging Widgets",
      "Next Steps",
    ]);
    expect(lessons.every((l) => l.url.startsWith(COURSE))).toBe(true);
  });

  it("resolves a lesson page URL to the same course", () => {
    const again = masterDevAdapter.parseOutline(synthetic(), `${COURSE}hello-widgets/`);
    expect(again.courseUrl).toBe(COURSE);
  });
});

describe("parseOutline refusals and limits", () => {
  it("refuses a URL that is not a course", () => {
    expect(() => masterDevAdapter.parseOutline(synthetic(), "https://example.com/x/")).toThrow(
      OutlineParseError,
    );
  });

  it("refuses a page with no table of contents", () => {
    expect(() =>
      masterDevAdapter.parseOutline(dom("<html><body><h1>Nothing</h1></body></html>"), COURSE),
    ).toThrow(/no sections/);
  });

  it("refuses a section list whose lessons are all off-origin", () => {
    const html = fixture("master-dev-course.html").replaceAll(
      "href=/courses/widget-basics/",
      "href=https://other.example/courses/widget-basics/",
    );
    expect(() => masterDevAdapter.parseOutline(dom(html), COURSE)).toThrow(OutlineParseError);
  });

  it("falls back to the h1 when there is no JSON-LD", () => {
    const html = fixture("master-dev-course.html").replace(
      /<script type=application\/ld\+json>.*?<\/script>/gs,
      "",
    );
    const outline = masterDevAdapter.parseOutline(dom(html), COURSE);
    expect(outline.title).toBe("Widget Basics, v1");
    expect(outline.instructor).toBeUndefined();
    expect(outline.totalSeconds).toBe(5099);
  });

  function manySections(count: number, lessonsEach: number): string {
    const groups = Array.from({ length: count }, (_, s) => {
      const items = Array.from(
        { length: lessonsEach },
        (_, l) =>
          `<li class=Course-Lesson-List-Item><h3 class=title><a href=/courses/widget-basics/s${s}-l${l}/>L${s}.${l}</a></h3></li>`,
      ).join("");
      return `<div class=Course-Lesson-Group><h3>S${s}</h3></div><ul class=Course-Lesson-List>${items}</ul>`;
    }).join("");
    return `<html><body><h1>Big</h1><section class=Course-TOC>${groups}</section></body></html>`;
  }

  it("accepts exactly the section limit and refuses one more", () => {
    expect(
      masterDevAdapter.parseOutline(dom(manySections(MAX_SECTIONS, 1)), COURSE).sections,
    ).toHaveLength(MAX_SECTIONS);
    expect(() =>
      masterDevAdapter.parseOutline(dom(manySections(MAX_SECTIONS + 1, 1)), COURSE),
    ).toThrow(/too many sections/);
  });

  it("refuses more lessons than the limit", () => {
    expect(() =>
      masterDevAdapter.parseOutline(dom(manySections(10, MAX_LESSONS / 10 + 1)), COURSE),
    ).toThrow(/too many lessons/);
  });

  it("trims long titles and descriptions", () => {
    const long = "x".repeat(500);
    const html = `<html><body><h1>T</h1><section class=Course-TOC><div class=Course-Lesson-Group><h3>${long}</h3></div><ul class=Course-Lesson-List><li class=Course-Lesson-List-Item><h3 class=title><a href=/courses/widget-basics/a/>${long}</a></h3><div class=description>${long.repeat(10)}</div></li></ul></section></body></html>`;
    const section = masterDevAdapter.parseOutline(dom(html), COURSE).sections[0]!;
    expect(section.title).toHaveLength(200);
    expect(section.lessons[0]!.title).toHaveLength(200);
    expect(section.lessons[0]!.description).toHaveLength(2000);
  });

  it("drops a repeated lesson URL", () => {
    const html = `<html><body><h1>T</h1><section class=Course-TOC><div class=Course-Lesson-Group><h3>S</h3></div><ul class=Course-Lesson-List><li class=Course-Lesson-List-Item><h3 class=title><a href=/courses/widget-basics/a/>A</a></h3></li><li class=Course-Lesson-List-Item><h3 class=title><a href=/courses/widget-basics/a/>A again</a></h3></li></ul></section></body></html>`;
    expect(masterDevAdapter.parseOutline(dom(html), COURSE).sections[0]!.lessons).toHaveLength(1);
  });
});

// Local only: the real page is gitignored, so this skips on CI and on fresh clones. It asserts
// counts and structure, never text.
const privatePage = path.join(
  import.meta.dirname,
  "../../../apps/web/test/fixtures/private/master-dev/course-ai-agents-v2.html",
);
describe.skipIf(!existsSync(privatePage))("private fixture: the real course page", () => {
  it("parses to 11 sections and 37 lessons ending at 07:11:15", () => {
    const outline = masterDevAdapter.parseOutline(
      dom(readFileSync(privatePage, "utf8")),
      "https://master.dev/courses/ai-agents-v2/",
    );
    expect(outline.sections.map((s) => s.lessons.length)).toEqual([
      2, 2, 2, 7, 3, 4, 4, 6, 3, 3, 1,
    ]);
    expect(outline.sections.flatMap((s) => s.lessons)).toHaveLength(37);
    expect(outline.sections.at(-1)!.lessons.at(-1)!.endSeconds).toBe(25_875);
    expect(outline.totalSeconds).toBe(25_875);
    expect(outline.subjectHint).toBe("artificial-intelligence");
    expect(outline.instructor).toBeTruthy();
    expect(outline.sections.reduce((n, s) => n + (s.durationSeconds ?? 0), 0)).toBe(25_839);
    for (const lesson of outline.sections.flatMap((s) => s.lessons)) {
      expect(lesson.url).toMatch(/^https:\/\/master\.dev\/courses\/ai-agents-v2\/[a-z0-9-]+\/$/);
    }
  });
});
