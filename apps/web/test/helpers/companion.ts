// A synthetic companion outline for tests: the course-sites package's made-up fixture page, parsed
// by the real adapter, with the course slug replaced by a per-run slug so every test file (and
// every run) owns its own `companion_url`. No real course text is used anywhere.
import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { masterDevAdapter, type CourseOutline } from "course-sites";

const FIXTURE = path.join(
  import.meta.dirname,
  "../../../../packages/course-sites/test/fixtures/master-dev-course.html",
);

export const FIXTURE_COUNTS = { sections: 3, lessons: 6, perSection: [2, 3, 1] } as const;

export function syntheticHtml(slug: string): string {
  return readFileSync(FIXTURE, "utf8").replaceAll("widget-basics", slug);
}

export function syntheticOutline(slug: string): CourseOutline {
  const url = `https://master.dev/courses/${slug}/`;
  const outline = masterDevAdapter.parseOutline(
    new JSDOM(syntheticHtml(slug)).window.document,
    url,
  );
  return { ...outline, title: `${outline.title} ${slug}` };
}
