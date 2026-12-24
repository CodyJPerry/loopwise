# course-sites: course outline adapters

Reads the public outline of a supported video course site into a plain `CourseOutline`: the course title, instructor and length, its sections, and each lesson's title, length, description and link. Loopwise uses it to build a [companion program](../../docs/USER-GUIDE.md#companion-programs) that follows the course section by section. master.dev is the first adapter.

## Why

A video course is many lessons watched over weeks, and the videos stay on the course site. The outline alone is enough to plan sections, offer Watch links and generate a topic per section, with no login, no scraping of paid content and no Claude call. Keeping the parsing in a small package with no dependencies lets the same code run on the server (with jsdom) and, later, in the extension (with `DOMParser`).

## How it works

- `CourseSiteAdapter` has two methods: `matchCourseUrl(url)` returns the canonical course URL for a course or lesson link (or null), and `parseOutline(doc, pageUrl)` reads a DOM `ParentNode`, not a string.
- `adapterForUrl(url)` picks the adapter from `ADAPTERS`. `lib/intake.ts` in the web app uses it client side to detect a course link in the Learn add box; `server/services/companion.ts` fetches the page, builds the DOM and imports the outline.
- Parsing is bounded (`MAX_SECTIONS`, `MAX_LESSONS`, title and description lengths) and throws `OutlineParseError` when the page does not look like a course outline.
- Files import siblings with `.ts` extensions, like `contracts` and `runner`.

## Use

```ts
import { adapterForUrl } from "course-sites";

const adapter = adapterForUrl(url);
const outline = adapter?.parseOutline(document, url);
```

```bash
pnpm --filter course-sites test
pnpm --filter course-sites typecheck
```

## Adding a site

Write an adapter in `src/` that implements `CourseSiteAdapter`, register it in `ADAPTERS` in `src/index.ts`, and test it against a saved fixture page. Keep the package free of dependencies and server imports. Tests never request a live course site.
