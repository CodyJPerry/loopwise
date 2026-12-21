import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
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

  it("says so when nothing is in motion", () => {
    const html = renderToStaticMarkup(createElement(InMotion, { items: [] }));
    expect(text(html)).toContain("Nothing started yet.");
  });
});
