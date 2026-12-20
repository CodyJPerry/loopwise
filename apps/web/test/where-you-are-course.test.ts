import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WhereYouAre, type WhereCourse, type WhereState } from "@/components/topic/where-you-are";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) => markup.replace(/<[^>]+>/g, "");

const strip = [
  { id: "m1", position: 1, state: "mastered" as const },
  { id: "m2", position: 2, state: "mastered" as const },
];
const mastered: WhereState = {
  kind: "mastered",
  total: 2,
  topicId: "t1",
  firstModuleId: "m1",
  modules: strip,
};
const setup: WhereState = {
  kind: "setup",
  title: "Add your first source",
  body: "Body",
  children: null,
};
const base: Omit<WhereCourse, "next"> = {
  position: 1,
  count: 3,
  programTitle: "JavaScript",
  programHref: "/programs/p1",
};

const render = (state: WhereState, course?: WhereCourse | null) =>
  renderToStaticMarkup(createElement(WhereYouAre, { state, topicTitle: "Scope", course }));

describe("Where you are for a course topic", () => {
  it("names the course and links the program", () => {
    const html = render(setup, base);
    expect(text(html)).toContain("Course 1 of 3 in JavaScript");
    expect(html).toContain('href="/programs/p1"');
    expect(html).not.toContain("next-course-heading");
  });

  it("offers Start on a ready next course once every module is mastered", () => {
    const html = render(mastered, {
      ...base,
      next: { position: 2, title: "Closures", state: "ready", href: "/programs/p1?start=c2" },
    });
    expect(text(html)).toContain("Course 1 completed.");
    expect(text(html)).toContain("Next course, ready to start");
    expect(text(html)).toContain("Course 2: Closures");
    expect(html).toContain('href="/programs/p1?start=c2"');
    expect(text(html)).toContain("Start course");
    expect(text(html)).not.toMatch(DASHES);
  });

  it("offers Continue on a next course that has started", () => {
    const html = render(mastered, {
      ...base,
      next: { position: 2, title: "Closures", state: "in-progress", href: "/topics/t2" },
    });
    expect(text(html)).toContain("Next course, in progress");
    expect(html).toContain('href="/topics/t2"');
    expect(text(html)).toContain("Continue");
  });

  it("says the program is done on the last course", () => {
    const html = render(mastered, { ...base, position: 3, next: null });
    expect(text(html)).toContain("That was the last of 3 courses.");
    expect(text(html)).toContain("See the program");
  });

  it("shows no course parts for a standalone topic", () => {
    const html = render(mastered, null);
    expect(text(html)).toContain("Every module mastered.");
    expect(text(html)).not.toContain("Course");
  });
});
