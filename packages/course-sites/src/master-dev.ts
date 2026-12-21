// master.dev course pages. The outline is plain server-rendered HTML (no embedded app state):
//   section.Course-TOC > div.Course-Lesson-Group (h3 title, div[data-group-duration])
//   followed by a sibling ul.Course-Lesson-List > li.Course-Lesson-List-Item
//   (h3.title > a[href], .timestamp span "HH:MM:SS - HH:MM:SS" from the course start, .description).
// JSON-LD (@type Course) gives the title and instructor. Only public marketing text is read.
import {
  DESCRIPTION_MAX_LENGTH,
  MAX_LESSONS,
  MAX_SECTIONS,
  OutlineParseError,
  TITLE_MAX_LENGTH,
  type CourseLessonOutline,
  type CourseOutline,
  type CourseSectionOutline,
  type CourseSiteAdapter,
} from "./types.ts";

const HOSTS = new Set(["master.dev", "www.master.dev"]);
const CANONICAL_ORIGIN = "https://master.dev";
const SLUG = /^[a-z0-9][a-z0-9-]*$/i;
const TIMESTAMP = /^(\d{1,2}):(\d{2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2}):(\d{2})$/;

const collapse = (text: string | null | undefined): string =>
  (text ?? "").replace(/\s+/g, " ").trim();
const clip = (text: string, max: number): string => text.slice(0, max).trimEnd();

/** `/courses/<slug>/` (or one lesson under it) on master.dev, as the canonical course URL. */
function matchCourseUrl(raw: string): { courseUrl: string } | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!HOSTS.has(url.hostname.toLowerCase())) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "courses" || parts.length < 2 || parts.length > 3) return null;
  if (!parts.slice(1).every((part) => SLUG.test(part))) return null;
  return { courseUrl: `${CANONICAL_ORIGIN}/courses/${parts[1]!.toLowerCase()}/` };
}

/** Course and lesson URLs of this course only; anything else is dropped. */
function lessonUrl(href: string, pageUrl: string, courseUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(href, pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!HOSTS.has(url.hostname.toLowerCase())) return null;
  const course = new URL(courseUrl);
  const parts = url.pathname.split("/").filter(Boolean);
  const courseParts = course.pathname.split("/").filter(Boolean);
  const underCourse = courseParts.every((part, i) => parts[i]?.toLowerCase() === part);
  if (!underCourse || parts.length !== courseParts.length + 1) return null;
  const slug = parts[courseParts.length]!;
  return SLUG.test(slug) ? `${course.origin}${course.pathname}${slug}/` : null;
}

function seconds(h: string, m: string, s: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

function parseTimestamp(text: string): { start: number; end: number } | null {
  const match = TIMESTAMP.exec(collapse(text));
  if (!match) return null;
  const start = seconds(match[1]!, match[2]!, match[3]!);
  const end = seconds(match[4]!, match[5]!, match[6]!);
  return end >= start ? { start, end } : null;
}

/** ISO 8601 durations such as PT7H10M. */
function parseIsoDuration(text: string | undefined): number | undefined {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(text?.trim() ?? "");
  if (!match || (!match[1] && !match[2] && !match[3])) return undefined;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

type CourseMeta = { title?: string; instructor?: string; workloadSeconds?: number };

function readJsonLd(doc: ParentNode): CourseMeta {
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown;
    try {
      data = JSON.parse(script.textContent ?? "");
    } catch {
      continue;
    }
    const node = (Array.isArray(data) ? data : [data]).find(
      (item): item is Record<string, unknown> =>
        typeof item === "object" &&
        item !== null &&
        (item as { "@type"?: unknown })["@type"] === "Course",
    );
    if (!node) continue;
    const author = Array.isArray(node.author) ? node.author[0] : node.author;
    const instance = Array.isArray(node.hasCourseInstance)
      ? node.hasCourseInstance[0]
      : node.hasCourseInstance;
    const workload =
      (instance as { courseWorkload?: unknown } | undefined)?.courseWorkload ?? node.timeRequired;
    return {
      title: typeof node.name === "string" ? collapse(node.name) : undefined,
      instructor:
        typeof (author as { name?: unknown } | undefined)?.name === "string"
          ? collapse((author as { name: string }).name)
          : undefined,
      workloadSeconds: parseIsoDuration(typeof workload === "string" ? workload : undefined),
    };
  }
  return {};
}

function subjectHint(doc: ParentNode): string | undefined {
  for (const link of doc.querySelectorAll('a[href^="/topics/"]')) {
    const slug = /^\/topics\/([a-z0-9-]+)\/?$/i.exec(link.getAttribute("href") ?? "")?.[1];
    if (slug) return slug.toLowerCase();
  }
  return undefined;
}

/** The list that belongs to a group: the next sibling lists before the next group. */
function listAfter(group: Element): Element | null {
  for (let node = group.nextElementSibling; node; node = node.nextElementSibling) {
    if (node.classList.contains("Course-Lesson-Group")) return null;
    if (node.classList.contains("Course-Lesson-List")) return node;
  }
  return null;
}

function readLesson(item: Element, pageUrl: string, courseUrl: string): CourseLessonOutline | null {
  const link = item.querySelector("h3.title a[href]");
  const url = lessonUrl(link?.getAttribute("href") ?? "", pageUrl, courseUrl);
  const title = clip(collapse(link?.textContent), TITLE_MAX_LENGTH);
  if (!url || !title) return null;
  const time = parseTimestamp(item.querySelector(".timestamp span")?.textContent ?? "");
  const description = clip(
    collapse(item.querySelector(".description")?.textContent),
    DESCRIPTION_MAX_LENGTH,
  );
  return {
    title,
    url,
    ...(time ? { startSeconds: time.start, endSeconds: time.end } : {}),
    ...(description ? { description } : {}),
  };
}

function readSections(doc: ParentNode, pageUrl: string, courseUrl: string): CourseSectionOutline[] {
  const sections: CourseSectionOutline[] = [];
  const seen = new Set<string>();
  for (const group of doc.querySelectorAll(".Course-TOC .Course-Lesson-Group")) {
    const title = clip(collapse(group.querySelector("h3")?.textContent), TITLE_MAX_LENGTH);
    const duration = Number(
      group.querySelector("[data-group-duration]")?.getAttribute("data-group-duration"),
    );
    const items = listAfter(group)?.querySelectorAll("li.Course-Lesson-List-Item") ?? [];
    const lessons: CourseLessonOutline[] = [];
    for (const item of items) {
      const lesson = readLesson(item, pageUrl, courseUrl);
      if (!lesson || seen.has(lesson.url)) continue;
      seen.add(lesson.url);
      lessons.push(lesson);
    }
    if (!title || lessons.length === 0) continue;
    sections.push({
      title,
      ...(Number.isFinite(duration) && duration > 0 ? { durationSeconds: duration } : {}),
      lessons,
    });
  }
  return sections;
}

function parseOutline(doc: ParentNode, pageUrl: string): CourseOutline {
  const matched = matchCourseUrl(pageUrl);
  if (!matched) throw new OutlineParseError("not a master.dev course URL");
  const { courseUrl } = matched;

  const sections = readSections(doc, pageUrl, courseUrl);
  if (sections.length === 0) throw new OutlineParseError("no sections with lessons found");
  if (sections.length > MAX_SECTIONS) throw new OutlineParseError("too many sections");
  const lessonCount = sections.reduce((n, s) => n + s.lessons.length, 0);
  if (lessonCount > MAX_LESSONS) throw new OutlineParseError("too many lessons");

  const meta = readJsonLd(doc);
  const title = clip(
    meta.title || collapse(doc.querySelector("h1")?.textContent),
    TITLE_MAX_LENGTH,
  );
  if (!title) throw new OutlineParseError("no course title found");

  const lastEnd = sections.at(-1)?.lessons.at(-1)?.endSeconds;
  const totalSeconds = lastEnd ?? meta.workloadSeconds;
  const hint = subjectHint(doc);
  return {
    site: "master-dev",
    courseUrl,
    title,
    ...(meta.instructor ? { instructor: clip(meta.instructor, TITLE_MAX_LENGTH) } : {}),
    ...(hint ? { subjectHint: hint } : {}),
    ...(totalSeconds ? { totalSeconds } : {}),
    sections,
  };
}

export const masterDevAdapter: CourseSiteAdapter = {
  site: "master-dev",
  matchCourseUrl,
  parseOutline,
};
