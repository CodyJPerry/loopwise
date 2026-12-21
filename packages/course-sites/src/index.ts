import { masterDevAdapter } from "./master-dev.ts";
import type { CourseSiteAdapter } from "./types.ts";

export * from "./types.ts";
export { masterDevAdapter } from "./master-dev.ts";

export const ADAPTERS: readonly CourseSiteAdapter[] = [masterDevAdapter];

/** The adapter that reads this URL as a course (or one of its lessons), or null. */
export function adapterForUrl(url: string): CourseSiteAdapter | null {
  return ADAPTERS.find((adapter) => adapter.matchCourseUrl(url) !== null) ?? null;
}
