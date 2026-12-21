// Shapes shared by the site adapters, the web server and (later) the extension. Pure types.

export type CourseLessonOutline = {
  title: string;
  /** Canonical absolute lesson URL: same origin as the course, under the course path. */
  url: string;
  /** Seconds from the start of the course. */
  startSeconds?: number;
  endSeconds?: number;
  description?: string;
};

export type CourseSectionOutline = {
  title: string;
  durationSeconds?: number;
  lessons: CourseLessonOutline[];
};

export type CourseOutline = {
  site: "master-dev";
  /** Canonical https URL with a trailing slash. */
  courseUrl: string;
  title: string;
  instructor?: string;
  /** The first /topics/<slug>/ link on the page. */
  subjectHint?: string;
  totalSeconds?: number;
  sections: CourseSectionOutline[];
};

export interface CourseSiteAdapter {
  site: CourseOutline["site"];
  /** Pure URL test; a lesson URL resolves to its course. */
  matchCourseUrl(url: string): { courseUrl: string } | null;
  /** Throws OutlineParseError with a short reason. */
  parseOutline(doc: ParentNode, pageUrl: string): CourseOutline;
}

/** Why an outline could not be read. The message is safe to log, never shown as course text. */
export class OutlineParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OutlineParseError";
  }
}

// Limits the parser enforces. The web service re-checks them against its own constants.
export const MAX_SECTIONS = 30;
export const MAX_LESSONS = 300;
export const TITLE_MAX_LENGTH = 200;
export const DESCRIPTION_MAX_LENGTH = 2000;
