// Semantic checks for the project challenge calls (rules JSON Schema cannot express). Like the
// other check files, each check returns retry-ready error strings (empty list = OK). Imports only
// types, so the web app can import this file from client components as `contracts/project`.
import type { ProjectBrief, ProjectReview } from "./types";

export type ProjectKind = "course" | "capstone";
export type ProjectDepth = "overview" | "working" | "deep";

export const PROJECT_LIMITS = {
  /** Required stories per kind, inclusive. */
  requiredStories: { course: [3, 6], capstone: [6, 10] } as Record<ProjectKind, [number, number]>,
  /** Bonus stories, either kind, inclusive. */
  bonusStories: [1, 3] as [number, number],
  /** A course project takes at most this share of its course's hours (at least 1 hour). */
  courseHoursShare: 0.3,
  maxSampleFiles: 3,
  maxFilenameLength: 64,
  wireframeMaxChars: 20_000,
  /** Improvements per review (the schema also caps it). */
  maxImprovements: 5,
} as const;

const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

/** Difficulty levels a project of this kind and program depth may have. */
export function allowedDifficulties(kind: ProjectKind, depth: ProjectDepth): string[] {
  if (kind === "course") return ["newbie", "junior"];
  if (depth === "overview") return ["junior"];
  if (depth === "working") return ["intermediate"];
  return ["advanced", "guru"];
}

/** The most hours a project may take for a course of `courseHours` hours. */
export function maxProjectHours(kind: ProjectKind, courseHours: number): number {
  const hours = Math.max(1, Math.round(courseHours));
  if (kind === "capstone") return hours;
  return Math.max(1, Math.ceil(hours * PROJECT_LIMITS.courseHoursShare));
}

/**
 * Whether an SVG wireframe is safe to show. The app renders it as an `<img>` data URI, so it
 * cannot run scripts or load anything anyway; this check is the second layer. Plain shapes and
 * text only: no script, foreignObject, event handlers, links, `url(`, `@import`, `<image`,
 * `<style>`, `<use>`, `<set>`, `<animate>`, doctype, or any entity other than `&amp;`, `&lt;`,
 * `&gt;`, `&quot;` and `&apos;`.
 */
export function isSafeWireframeSvg(svg: string): boolean {
  const text = svg.trim();
  if (text.length === 0 || text.length > PROJECT_LIMITS.wireframeMaxChars) return false;
  if (!/^<svg[\s>]/i.test(text) || !/<\/svg>\s*$/i.test(text)) return false;
  const banned = [
    /<script/i,
    /foreignobject/i,
    /\son[a-z]+\s*=/i,
    /href\s*=/i,
    /xlink/i,
    /url\s*\(/i,
    /@import/i,
    /<image/i,
    /<style/i,
    /<use\b/i,
    /<iframe/i,
    /<embed/i,
    /<object/i,
    /<!doctype/i,
    /<!entity/i,
    /<\?/,
    /javascript:/i,
    /data:/i,
    // Animation can set an attribute (such as href) after the checks above, so none is allowed.
    /<set\b/i,
    /<animate/i,
    // Entity-encoded names would slip past every check above, so only the five plain XML
    // entities are allowed and numeric references are not.
    /&#/,
    /&(?!(?:amp|lt|gt|quot|apos);)/i,
  ];
  return !banned.some((pattern) => pattern.test(text));
}

const PLAIN_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function plainFilenameError(label: string, filename: string): string | null {
  if (filename.length > PROJECT_LIMITS.maxFilenameLength) {
    return `${label} filename "${filename}" is longer than ${PROJECT_LIMITS.maxFilenameLength} characters`;
  }
  if (filename.includes("/") || filename.includes("\\") || filename.includes("..")) {
    return `${label} filename "${filename}" must be a plain file name with no folders or ".."`;
  }
  if (!PLAIN_FILENAME.test(filename)) {
    return `${label} filename "${filename}" may only use letters, digits, dot, dash and underscore`;
  }
  return null;
}

/** Every string inside a value, with a label for where it was found. */
function* strings(value: unknown, label: string): Generator<[string, string]> {
  if (typeof value === "string") yield [label, value];
  else if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) yield* strings(item, `${label}[${i}]`);
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) yield* strings(item, `${label}.${key}`);
  }
}

function dashErrors(value: unknown): string[] {
  const errors: string[] = [];
  for (const [label, text] of strings(value, "$")) {
    if (DASH.test(text)) {
      errors.push(`${label} contains an em or en dash; rewrite it with a comma, colon or period`);
    }
  }
  return errors.slice(0, 5);
}

export type BriefCheckContext = {
  kind: ProjectKind;
  depth: ProjectDepth;
  /** The course's planned hours; null when unknown (the hours rule is skipped). */
  courseHours: number | null;
  /**
   * The concept keys (`c1`...) the prompt offered. Omit or pass an empty list when none were
   * offered: any tag is then an error, because there is nothing it could refer to.
   */
  conceptKeys?: string[];
};

/** Most concepts one story may name (the schema enforces the same limit). */
export const MAX_STORY_CONCEPTS = 3;

/** Rules for a project brief beyond its JSON Schema. */
export function checkProjectBrief(brief: ProjectBrief, ctx: BriefCheckContext): string[] {
  const errors: string[] = [];

  const ids = new Set<string>();
  for (const story of brief.user_stories) {
    if (ids.has(story.id)) errors.push(`story id ${story.id} is used twice`);
    ids.add(story.id);
  }
  const required = brief.user_stories.filter((s) => s.required).length;
  const bonus = brief.user_stories.length - required;
  const [reqMin, reqMax] = PROJECT_LIMITS.requiredStories[ctx.kind];
  if (required < reqMin || required > reqMax) {
    errors.push(
      `a ${ctx.kind} project needs ${reqMin} to ${reqMax} required stories, but this has ${required}`,
    );
  }
  const [bonusMin, bonusMax] = PROJECT_LIMITS.bonusStories;
  if (bonus < bonusMin || bonus > bonusMax) {
    errors.push(`a project needs ${bonusMin} to ${bonusMax} Bonus stories, but this has ${bonus}`);
  }

  const levels = allowedDifficulties(ctx.kind, ctx.depth);
  if (!levels.includes(brief.difficulty)) {
    errors.push(
      `difficulty ${brief.difficulty} does not fit a ${ctx.kind} project in a ${ctx.depth} program; use ${levels.join(" or ")}`,
    );
  }

  if (ctx.courseHours !== null) {
    const most = maxProjectHours(ctx.kind, ctx.courseHours);
    if (brief.estimated_hours > most) {
      errors.push(
        `estimated_hours ${brief.estimated_hours} is more than the ${most} hours this ${ctx.kind} project may take`,
      );
    }
  }

  const assets = brief.assets;
  if (assets.sample_data.length > PROJECT_LIMITS.maxSampleFiles) {
    errors.push(`at most ${PROJECT_LIMITS.maxSampleFiles} sample data files are allowed`);
  }
  const names = new Set<string>();
  for (const file of assets.sample_data) {
    const problem = plainFilenameError("sample data", file.filename);
    if (problem) errors.push(problem);
    if (names.has(file.filename))
      errors.push(`sample data filename ${file.filename} is used twice`);
    names.add(file.filename);
  }
  const testsProblem = plainFilenameError("acceptance tests", assets.acceptance_tests.filename);
  if (testsProblem) errors.push(testsProblem);

  if (assets.wireframe_svg.trim() !== "" && !isSafeWireframeSvg(assets.wireframe_svg)) {
    errors.push(
      "wireframe_svg is not safe: use plain <svg> shapes and text only (no script, style, image, use, links, url(), event handlers or foreignObject), under 20000 characters, or leave it empty",
    );
  }

  errors.push(...conceptTagErrors(brief, ctx.conceptKeys ?? []));

  return [...errors, ...dashErrors(brief)];
}

/** Hard errors for the concept tags on stories (the retry feeds these back to the model). */
function conceptTagErrors(brief: ProjectBrief, offered: string[]): string[] {
  const errors: string[] = [];
  const known = new Set(offered);
  for (const story of brief.user_stories) {
    const tags = story.concepts ?? [];
    if (tags.length > MAX_STORY_CONCEPTS) {
      errors.push(`story ${story.id} names ${tags.length} concepts; at most ${MAX_STORY_CONCEPTS}`);
    }
    for (const tag of tags) {
      if (known.size === 0) {
        errors.push(
          `story ${story.id} names concept ${tag}, but no concepts were offered; leave concepts out`,
        );
      } else if (!known.has(tag)) {
        errors.push(
          `story ${story.id} names concept ${tag}, which is not one of: ${offered.join(", ")}`,
        );
      }
    }
  }
  return errors;
}

/**
 * Soft findings that never fail a brief: when concepts were offered, a required story with no tag
 * cannot feed mastery evidence. The caller records these in the project's `attempts`.
 */
export function projectBriefNotes(brief: ProjectBrief, conceptKeys: string[]): string[] {
  if (conceptKeys.length === 0) return [];
  return brief.user_stories
    .filter((story) => story.required && (story.concepts ?? []).length === 0)
    .map(
      (story) => `required story ${story.id} has no concept tag, so it adds no mastery evidence`,
    );
}

export type ReviewCheckContext = {
  /** Every story id of the brief, required or Bonus. */
  storyIds: readonly string[];
  /** The files that were sent to the model, with their line counts. */
  files: readonly { path: string; lineCount: number }[];
};

/** Rules for a project review beyond its JSON Schema. */
export function checkProjectReview(review: ProjectReview, ctx: ReviewCheckContext): string[] {
  const errors: string[] = [];
  const lines = new Map(ctx.files.map((f) => [f.path, f.lineCount]));

  const wanted = new Set(ctx.storyIds);
  const seen = new Set<string>();
  for (const result of review.stories) {
    if (!wanted.has(result.story_id)) {
      errors.push(`story ${result.story_id} is not in the brief`);
      continue;
    }
    if (seen.has(result.story_id)) errors.push(`story ${result.story_id} is reviewed twice`);
    seen.add(result.story_id);
  }
  for (const id of ctx.storyIds) {
    if (!seen.has(id)) errors.push(`story ${id} has no result; review every story exactly once`);
  }

  for (const result of review.stories) {
    if (result.status === "met" && result.evidence.length === 0) {
      errors.push(`story ${result.story_id} is met but cites no evidence (file and lines)`);
    }
    for (const item of result.evidence) {
      const where = `story ${result.story_id} evidence ${item.path}`;
      const count = lines.get(item.path);
      if (count === undefined) {
        errors.push(`${where} is not one of the files you were given`);
      } else if (item.line_start < 1 || item.line_end < item.line_start || item.line_end > count) {
        errors.push(
          `${where} lines ${item.line_start} to ${item.line_end} are outside the file (1 to ${count})`,
        );
      }
    }
  }

  if (review.improvements.length > PROJECT_LIMITS.maxImprovements) {
    errors.push(`at most ${PROJECT_LIMITS.maxImprovements} improvements are allowed`);
  }
  for (const item of review.improvements) {
    if (item.path === "") continue;
    const count = lines.get(item.path);
    if (count === undefined) {
      errors.push(
        `improvement "${item.title}" names ${item.path}, which is not a file you were given`,
      );
    } else if (item.line > count) {
      errors.push(
        `improvement "${item.title}" line ${item.line} is outside ${item.path} (1 to ${count})`,
      );
    }
  }

  return [...errors, ...dashErrors(review)];
}
