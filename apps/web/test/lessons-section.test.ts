import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LessonsState } from "@/server/services/lessons";

// The components import the real server actions; stub them so no database or queue is touched.
vi.mock("@/server/actions/lessons", () => ({
  ensureLessonsAction: vi.fn(),
  retryLessonsAction: vi.fn(),
  markLessonReadAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

const { LessonsSection } = await import("@/components/lesson/lessons-section");

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const render = (state: LessonsState | null) =>
  renderToStaticMarkup(createElement(LessonsSection, { state, topicId: "t", moduleId: "m" }));

const lesson = (position: number, read: boolean) => ({
  id: `l${position}`,
  position,
  title: `Lesson title ${position}`,
  minutes: 5 + position,
  read,
  conceptNames: ["Scope"],
});
const READY: LessonsState = {
  moduleId: "m",
  status: "ready",
  error: null,
  lessons: [lesson(1, true), lesson(2, false), lesson(3, false)],
  gate: { open: false, reasons: ["Read 2 more lessons first."] },
};

describe("Lessons section", () => {
  it("lists lessons in order with read marks, minutes and the next one to read", () => {
    const html = render(READY);
    const words = text(html);
    expect(words).toContain("1 of 3 read");
    expect(words).toContain("About 15 min left");
    expect(words).toMatch(/Lesson 1: Lesson title 1 .*6 min Read/);
    expect(words).toMatch(/Lesson 2: Lesson title 2 .*7 min Read next/);
    expect(words).toMatch(/Lesson 3: Lesson title 3 .*8 min Not read/);
    expect(html).toContain('href="/topics/t/modules/m/lessons/2"');
    expect(words).toContain("Continue with lesson 2");
    expect(html).toContain('aria-valuetext="1 of 3 lessons read"');
    expect(words).not.toMatch(DASHES);
  });

  it("says the quiz is open once every lesson is read", () => {
    const words = text(
      render({
        ...READY,
        lessons: READY.lessons.map((l) => ({ ...l, read: true })),
        gate: { open: true, reasons: [] },
      }),
    );
    expect(words).toContain("All lessons read. Start the quiz");
    expect(words).not.toContain("Continue with lesson");
  });

  it("shows the writing and failed states", () => {
    const generating = text(render({ ...READY, status: "generating", lessons: [] }));
    expect(generating).toContain("Writing your lessons...");
    const failed = render({ ...READY, status: "failed", error: "Bad output.", lessons: [] });
    expect(failed).toContain('role="alert"');
    expect(text(failed)).toContain("Lessons could not be written. Bad output.");
    expect(text(failed)).toContain("Try again");
    expect(text(render(null))).toContain("The lessons could not be loaded");
  });

  it("renders inline markdown in lesson titles without nesting links", () => {
    const html = render({
      ...READY,
      lessons: [
        { ...lesson(1, false), title: "`let` and [const](https://example.org) <b>x</b>" },
      ],
    });
    expect(html).toMatch(/<code[^>]*>let<\/code>/);
    expect(html).not.toContain("`");
    expect(html).not.toContain("https://example.org");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});
