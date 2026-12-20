// Focus mode: while the learner answers questions the header is hidden and the runner shows its
// own Exit link and progress bar. Pure, so the header (a client component) and tests share it.

const MODULE = String.raw`/topics/[^/]+/modules/[^/]+`;
const FOCUS_PATHS = [
  new RegExp(String.raw`^${MODULE}/quiz$`),
  new RegExp(String.raw`^${MODULE}/practice/[^/]+$`),
  new RegExp(String.raw`^${MODULE}/assessment/[^/]+$`),
];

/**
 * True on the quiz, practice set and assessment pages, and on /review while a session is open
 * (`?session=<id>`). False for everything else, including the module page itself and the review
 * queue without a session.
 */
export function isFocusRoute(pathname: string, search: URLSearchParams): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (path === "/review") return (search.get("session") ?? "") !== "";
  return FOCUS_PATHS.some((re) => re.test(path));
}
