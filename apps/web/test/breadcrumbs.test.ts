import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Breadcrumbs, topicCrumbs } from "@/components/breadcrumbs";

const topic = { id: "t1", title: "Closures" };
const course = { programId: "p1", programTitle: "JavaScript", position: 2 };
const text = (markup: string) => markup.replace(/<[^>]+>/g, "");

describe("topic crumbs", () => {
  it("starts Learn / {title} for a standalone topic", () => {
    expect(topicCrumbs(topic)).toEqual([
      { label: "Learn", href: "/learn" },
      { label: "Closures", href: "/topics/t1" },
    ]);
    expect(topicCrumbs(topic, null)).toEqual(topicCrumbs(topic));
  });

  it("reads Learn / program / course for a course topic", () => {
    expect(topicCrumbs(topic, course)).toEqual([
      { label: "Learn", href: "/learn" },
      { label: "JavaScript", href: "/programs/p1" },
      { label: "Course 2", href: "/topics/t1" },
    ]);
  });

  it("names a companion program's course by its section", () => {
    expect(topicCrumbs(topic, { ...course, companion: true })).toEqual([
      { label: "Learn", href: "/learn" },
      { label: "JavaScript", href: "/programs/p1" },
      { label: "Section 2", href: "/topics/t1" },
    ]);
    expect(topicCrumbs(topic, { ...course, companion: false })).toEqual(topicCrumbs(topic, course));
  });

  it("renders a module trail under a course with the module as the current page", () => {
    const html = renderToStaticMarkup(
      createElement(Breadcrumbs, {
        items: [...topicCrumbs(topic, course), { label: "Module 1 of 7" }],
      }),
    );
    expect(text(html)).toBe("Learn/JavaScript/Course 2/Module 1 of 7");
    expect(html).toContain('href="/programs/p1"');
    expect(html).toContain('href="/topics/t1"');
    expect(html).toMatch(/aria-current="page"[^>]*>Module 1 of 7</);
    expect(html).not.toContain("Closures");
  });
});
