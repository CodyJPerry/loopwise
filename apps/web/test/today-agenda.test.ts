import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// WatchActions imports the real server action; stub it so no database is touched.
vi.mock("@/server/actions/companion", () => ({ setLessonWatchedAction: vi.fn() }));
const { WatchActions } = await import("@/components/today/watch-actions");
import {
  AgendaPanel,
  IN_MOTION_LIMIT,
  InMotion,
  NextUp,
  stepMinutes,
  type InMotionItem,
} from "@/components/today/agenda";
import type { TodayStep } from "@/lib/today-plan";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) => markup.replace(/<[^>]+>/g, "");

const step = (over: Partial<TodayStep> = {}): TodayStep => ({
  kind: "continue",
  title: "Read Lesson 1: Counters",
  detail: "Closures, module 1 of 3. Lesson 1 of 2: Counters.",
  minutes: 4,
  href: "/topics/t1/modules/m1/lessons/1",
  actionLabel: "Read lesson",
  ...over,
});

const item = (over: Partial<InMotionItem> = {}): InMotionItem => ({
  kind: "topic",
  id: "t1",
  title: "Closures",
  href: "/topics/t1",
  total: 4,
  mastered: 1,
  share: 0.25,
  ...over,
});

describe("stepMinutes", () => {
  it("labels a step's estimate, and stays quiet for waiting steps and reviews", () => {
    expect(stepMinutes(step())).toBe("About 4 min");
    expect(stepMinutes(step({ minutes: 1 }))).toBe("About 1 min");
    expect(stepMinutes(step({ minutes: 0 }))).toBeNull();
    // A review's detail already opens with "About 6 minutes."
    expect(stepMinutes(step({ kind: "review", minutes: 6 }))).toBeNull();
  });
});

describe("NextUp", () => {
  it("leads with the kind, the title and one action", () => {
    const html = renderToStaticMarkup(createElement(NextUp, { step: step(), title: "Read it" }));
    expect(text(html)).toMatch(/^Next up · Keep going/);
    expect(html).toContain('href="/topics/t1/modules/m1/lessons/1"');
    expect(text(html)).toContain("About 4 min");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(DASHES.test(text(html))).toBe(false);
  });

  it("uses the slot in place of the link (the one-press review start)", () => {
    const html = renderToStaticMarkup(
      createElement(NextUp, {
        step: step({ kind: "review" }),
        title: "Review 3 concepts",
        actionSlot: createElement("button", { type: "button" }, "Start review"),
      }),
    );
    expect(html).not.toContain("<a ");
    expect(text(html)).toContain("Start review");
  });
});

describe("AgendaPanel", () => {
  it("holds the page heading and links to Learn", () => {
    const html = renderToStaticMarkup(
      createElement(AgendaPanel, {
        headline: "Nothing on the agenda yet.",
        body: "Add a link in Learn.",
        tone: "solid",
        link: { href: "/learn", label: "Add something to learn" },
      }),
    );
    expect(html).toMatch(/<h1 id="today-heading"[^>]*>Nothing on the agenda yet\.<\/h1>/);
    expect(html).toContain('href="/learn"');
    expect(text(html)).toContain("Add something to learn");
  });
});

describe("InMotion", () => {
  it(`shows at most ${IN_MOTION_LIMIT} rows with their share, then Everything in Learn`, () => {
    const items = ["a", "b", "c", "d"].map((id) =>
      item({ id, title: `T-${id}`, href: `/x/${id}` }),
    );
    const html = renderToStaticMarkup(createElement(InMotion, { items }));
    expect(html.match(/role="meter"/g)).toHaveLength(IN_MOTION_LIMIT);
    expect(html).not.toContain("T-d");
    expect(text(html)).toContain("25%");
    expect(html).toContain('aria-valuetext="1 of 4 modules mastered"');
    expect(html).toContain('href="/learn"');
  });

  it("words a program's share as courses, and a topic without a path as No path yet", () => {
    const html = renderToStaticMarkup(
      createElement(InMotion, {
        items: [
          item({ kind: "program", id: "p1", total: 3, mastered: 2, share: 2 / 3 }),
          item({ id: "t2", total: 0, mastered: 0, share: 0 }),
        ],
      }),
    );
    expect(html).toContain('aria-valuetext="2 of 3 courses completed"');
    expect(text(html)).toContain("No path yet");
  });

  it("words a companion's share as lessons watched", () => {
    const html = renderToStaticMarkup(
      createElement(InMotion, {
        items: [
          item({
            kind: "companion",
            id: "cp1",
            total: 4,
            mastered: 2,
            share: 0.5,
            watched: { done: 2, total: 4 },
          }),
        ],
      }),
    );
    expect(html).toContain('aria-valuetext="2 of 4 lessons watched"');
    expect(html).toContain('aria-label="Closures lessons watched"');
    expect(text(html)).toContain("Companion: ");
  });

  it("says so when nothing is in motion", () => {
    const html = renderToStaticMarkup(createElement(InMotion, { items: [] }));
    expect(text(html)).toContain("Nothing started yet.");
  });
});

describe("WatchActions", () => {
  const render = (tone: "lead" | "queue") =>
    renderToStaticMarkup(
      createElement(WatchActions, {
        lessonId: "l3",
        lessonTitle: "Tool calling",
        url: "https://courses.example/agents/tool-calling/",
        tone,
      }),
    );

  it("opens the lesson on the course site in a new tab, named for screen readers", () => {
    const html = render("lead");
    expect(html).toMatch(
      /<a href="https:\/\/courses\.example\/agents\/tool-calling\/" target="_blank" rel="noopener noreferrer"/,
    );
    expect(text(html)).toContain("Watch Tool calling on the course site (opens in a new tab)");
  });

  it("marks that lesson watched through the action's hidden fields", () => {
    const html = render("queue");
    expect(html).toContain('name="lessonId" value="l3"');
    expect(html).toContain('name="watched" value="true"');
    expect(html).toMatch(/<button type="submit"[^>]*>.*Mark watched/);
    expect(DASHES.test(text(html))).toBe(false);
  });
});

describe("NextUp for a lesson to watch", () => {
  it("labels the kind Companion and keeps the slot as the only action", () => {
    const html = renderToStaticMarkup(
      createElement(NextUp, {
        step: step({
          kind: "watch-lesson",
          title: "Watch next: Tool calling",
          detail: "AI Agents · Section 2",
          minutes: 12,
          href: "https://courses.example/agents/tool-calling/",
          actionLabel: "Watch",
          watch: { lessonId: "l3", lessonTitle: "Tool calling" },
        }),
        title: "Watch next: Tool calling",
        actionSlot: createElement("span", null, "slot"),
      }),
    );
    expect(text(html)).toMatch(/^Next up · Companion/);
    expect(text(html)).toContain("AI Agents · Section 2 About 12 min");
    expect(html).not.toContain("<a ");
  });
});
