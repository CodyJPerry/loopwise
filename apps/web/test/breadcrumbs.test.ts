import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Breadcrumbs, topicCrumbs } from "@/components/breadcrumbs";

const topic = { id: "t1", title: "Closures" };
const course = { programId: "p1", programTitle: "JavaScript", position: 2 };
const text = (markup: string) => markup.replace(/<[^>]+>/g, "");

describe("topic crumbs", () => {
  it("keeps Topics / {title} for a standalone topic", () => {
    expect(topicCrumbs(topic)).toEqual([
      { label: "Topics", href: "/topics" },
      { label: "Closures", href: "/topics/t1" },
    ]);
    expect(topicCrumbs(topic, null)).toEqual(topicCrumbs(topic));
  });

  it("starts from the program for a course topic", () => {
    expect(topicCrumbs(topic, course)).toEqual([
      { label: "Programs", href: "/programs" },
      { label: "JavaScript", href: "/programs/p1" },
      { label: "Course 2", href: "/topics/t1" },
    ]);
  });

  it("renders a module trail under a course with the module as the current page", () => {
    const html = renderToStaticMarkup(
      createElement(Breadcrumbs, {
        items: [...topicCrumbs(topic, course), { label: "Module 1 of 7" }],
      }),
    );
    expect(text(html)).toBe("Programs/JavaScript/Course 2/Module 1 of 7");
    expect(html).toContain('href="/programs/p1"');
    expect(html).toContain('href="/topics/t1"');
    expect(html).toMatch(/aria-current="page"[^>]*>Module 1 of 7</);
    expect(html).not.toContain("Closures");
  });
});
