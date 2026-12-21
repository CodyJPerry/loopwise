// Semantic checks for the program-drafting calls (rules JSON Schema cannot express). Like the other
// check files, each function returns retry-ready error strings (empty list = OK).
//
// `analyzeProgramDraft` splits a draft's problems in two, because the owner may edit a draft:
// - errors: the draft cannot be turned into a program (a forward prerequisite, an unknown source id,
//   duplicate titles). They block saving and creating.
// - warnings: the draft breaks a drafting rule but is still a usable program (outside the depth's
//   size or hour budget, no closing capstone, an objective without an action verb). They are shown
//   to the owner and never block.
// `checkProgramDraft` is the strict form for Claude's own output: errors and warnings both count.
import type { DraftCourse, ProgramDraft, ProgramReplan } from "./types";

type IdSet = ReadonlySet<string> | readonly string[];
const toSet = (ids: IdSet): ReadonlySet<string> => (ids instanceof Set ? ids : new Set(ids));

export type DraftDepth = "overview" | "working" | "deep";

/** Largest program the app stores; mirrors MAX_COURSES in apps/web/src/lib/course-state.ts. */
export const DRAFT_MAX_COURSES = 30;

/** Course count range and hour budget per depth. Hours mirror PROGRAM_DEPTH_HOURS in the web app. */
export const DRAFT_BUDGET: Record<DraftDepth, { courses: [number, number]; hours: number }> = {
  overview: { courses: [3, 6], hours: 10 },
  working: { courses: [5, 12], hours: 40 },
  deep: { courses: [8, 20], hours: 100 },
};

/** Total hours may differ from the depth budget by this share either way. */
export const DRAFT_HOURS_TOLERANCE = 0.3;

/** A course objective starts with one of these verbs (lower case, base form). */
export const OBJECTIVE_VERBS = [
  "explain",
  "implement",
  "build",
  "debug",
  "compare",
  "use",
  "design",
  "test",
  "refactor",
  "evaluate",
  "model",
  "trace",
  "write",
  "deploy",
  "measure",
  "choose",
  "analyze",
  "predict",
  "describe",
  "apply",
] as const;

const VERB_SET: ReadonlySet<string> = new Set(OBJECTIVE_VERBS);

/** True when the first word of an objective is on the verb list (case-insensitive). */
export function startsWithObjectiveVerb(objective: string): boolean {
  const first = /^[\s"'(]*([A-Za-z]+)/.exec(objective)?.[1]?.toLowerCase();
  return first !== undefined && VERB_SET.has(first);
}

export type DraftCheckContext = {
  depth: DraftDepth;
  /** Ids of the approved library entries the model was shown. */
  libraryIds: IdSet;
  /** URLs of the research result's sources. */
  researchUrls: IdSet;
  /** URLs of the research result's curricula. */
  curriculumUrls: IdSet;
};

export type DraftAnalysis = { errors: string[]; warnings: string[] };

const courseLabel = (position: number, course: Pick<DraftCourse, "title">) =>
  `course ${position} '${course.title}'`;

function objectiveIssues(label: string, course: DraftCourse): string[] {
  const issues: string[] = [];
  if (course.objectives.length < 2 || course.objectives.length > 4) {
    issues.push(`${label} needs 2 to 4 objectives (it has ${course.objectives.length})`);
  }
  for (const objective of course.objectives) {
    if (!startsWithObjectiveVerb(objective)) {
      issues.push(
        `${label} objective "${objective.slice(0, 60)}" must start with an action verb (${OBJECTIVE_VERBS.join(", ")})`,
      );
    }
  }
  return issues;
}

function sourceIssues(
  label: string,
  course: DraftCourse,
  libraryIds: ReadonlySet<string>,
  researchUrls: ReadonlySet<string>,
): string[] {
  const issues: string[] = [];
  for (const id of course.library_source_ids) {
    if (!libraryIds.has(id)) {
      issues.push(`${label} uses library source '${id}' which is not in the supplied library list`);
    }
  }
  for (const url of course.research_source_urls) {
    if (!researchUrls.has(url)) {
      issues.push(`${label} uses research source ${url} which is not in the research result`);
    }
  }
  return issues;
}

/** Hours band for a depth, rounded to whole hours. */
export function draftHoursBand(depth: DraftDepth): { min: number; max: number } {
  const target = DRAFT_BUDGET[depth].hours;
  return {
    min: Math.ceil(target * (1 - DRAFT_HOURS_TOLERANCE)),
    max: Math.floor(target * (1 + DRAFT_HOURS_TOLERANCE)),
  };
}

export function analyzeProgramDraft(draft: ProgramDraft, ctx: DraftCheckContext): DraftAnalysis {
  const errors: string[] = [];
  const warnings: string[] = [];
  const libraryIds = toSet(ctx.libraryIds);
  const researchUrls = toSet(ctx.researchUrls);
  const curriculumUrls = toSet(ctx.curriculumUrls);
  const { courses } = draft;

  if (courses.length === 0) errors.push("the program needs at least one course");
  if (courses.length > DRAFT_MAX_COURSES) {
    errors.push(`use at most ${DRAFT_MAX_COURSES} courses (there are ${courses.length})`);
  }

  const titles = new Set<string>();
  courses.forEach((course, index) => {
    const position = index + 1;
    const label = courseLabel(position, course);
    const key = course.title.trim().toLowerCase();
    if (titles.has(key)) errors.push(`${label} repeats an earlier course title`);
    titles.add(key);

    for (const pre of course.prerequisites) {
      if (!Number.isInteger(pre) || pre < 1 || pre >= position) {
        errors.push(
          `${label} lists prerequisite ${pre}; prerequisites must be earlier course numbers (1 to ${position - 1})`,
        );
      }
    }
    errors.push(...sourceIssues(label, course, libraryIds, researchUrls));
    warnings.push(...objectiveIssues(label, course));
  });

  for (const url of draft.reference_urls) {
    if (!curriculumUrls.has(url)) {
      errors.push(`reference ${url} is not one of the research result's curricula`);
    }
  }

  // Exactly one capstone, and it closes the program.
  const capstones = courses.flatMap((c, i) => (c.kind === "capstone" ? [i + 1] : []));
  if (capstones.length !== 1 || capstones[0] !== courses.length) {
    warnings.push(
      `the program needs exactly one capstone and it must be the last course (capstones at: ${capstones.join(", ") || "none"})`,
    );
  }

  const [minCourses, maxCourses] = DRAFT_BUDGET[ctx.depth].courses;
  const upper = Math.min(maxCourses, DRAFT_MAX_COURSES);
  if (courses.length < minCourses || courses.length > upper) {
    warnings.push(
      `a ${ctx.depth} program has ${minCourses} to ${upper} courses (this has ${courses.length})`,
    );
  }
  const total = courses.reduce((sum, c) => sum + c.hours, 0);
  const band = draftHoursBand(ctx.depth);
  if (total < band.min || total > band.max) {
    warnings.push(
      `total hours should be ${band.min} to ${band.max} for a ${ctx.depth} program (this is ${total})`,
    );
  }
  return { errors, warnings };
}

/** Strict check of Claude's own draft: every rule is an error that triggers the one retry. */
export function checkProgramDraft(draft: ProgramDraft, ctx: DraftCheckContext): string[] {
  const { errors, warnings } = analyzeProgramDraft(draft, ctx);
  return [...errors, ...warnings];
}

export type RedraftCheckContext = {
  /** 1-based position of the course being replaced. */
  position: number;
  /** The replaced course's kind: a capstone stays a capstone, a core course stays core. */
  kind: DraftCourse["kind"];
  /** Titles of the other courses in the draft. */
  otherTitles: readonly string[];
  libraryIds: IdSet;
  researchUrls: IdSet;
};

export function checkCourseRedraft(course: DraftCourse, ctx: RedraftCheckContext): string[] {
  const errors: string[] = [];
  const label = courseLabel(ctx.position, course);
  if (course.kind !== ctx.kind) {
    errors.push(`${label} must keep kind '${ctx.kind}' (it is '${course.kind}')`);
  }
  const key = course.title.trim().toLowerCase();
  if (ctx.otherTitles.some((t) => t.trim().toLowerCase() === key)) {
    errors.push(`${label} repeats the title of another course`);
  }
  for (const pre of course.prerequisites) {
    if (!Number.isInteger(pre) || pre < 1 || pre >= ctx.position) {
      errors.push(
        `${label} lists prerequisite ${pre}; prerequisites must be earlier course numbers (1 to ${ctx.position - 1})`,
      );
    }
  }
  errors.push(...objectiveIssues(label, course));
  errors.push(...sourceIssues(label, course, toSet(ctx.libraryIds), toSet(ctx.researchUrls)));
  return errors;
}

export type ReplanCheckContext = {
  /** Number of courses in the program. */
  courseCount: number;
  /** How many courses from position 1 are started or completed (the fixed prefix). */
  startedCount: number;
  /** Ids of the courses that have not started. Edits and removals may only name these. */
  unstartedCourseIds: IdSet;
  /** Courses that must not be removed (the capstone). */
  protectedCourseIds?: IdSet;
  /** Concept names that were weak; when given, every reason must name at least one. */
  weakConceptNames?: readonly string[];
  /** Titles of every course now, for the duplicate check on inserts and renames. */
  existingTitles?: readonly string[];
  libraryIds?: IdSet;
  researchUrls?: IdSet;
};

export function checkProgramReplan(plan: ProgramReplan, ctx: ReplanCheckContext): string[] {
  const errors: string[] = [];
  const unstarted = toSet(ctx.unstartedCourseIds);
  const protectedIds = toSet(ctx.protectedCourseIds ?? []);
  const titles = new Set((ctx.existingTitles ?? []).map((t) => t.trim().toLowerCase()));
  const weak = (ctx.weakConceptNames ?? []).map((n) => n.toLowerCase());
  const touched = new Set<string>();
  let inserts = 0;
  let removals = 0;

  plan.changes.forEach((change, index) => {
    const label = `change ${index + 1} (${change.op})`;
    if (weak.length > 0 && !weak.some((name) => change.reason.toLowerCase().includes(name))) {
      errors.push(`${label} reason must name at least one weak concept`);
    }
    if (change.op === "insert") {
      inserts += 1;
      const course = change.course;
      const after = change.after_position;
      if (!course) errors.push(`${label} needs a course`);
      if (after === undefined) {
        errors.push(`${label} needs after_position`);
      } else if (after < ctx.startedCount || after > ctx.courseCount) {
        errors.push(
          `${label} after_position ${after} must be from ${ctx.startedCount} (the last started course) to ${ctx.courseCount}; started courses cannot move`,
        );
      }
      if (change.course_id !== undefined) errors.push(`${label} must not set course_id`);
      if (course) {
        const courseLabelText = `${label} course '${course.title}'`;
        if (course.kind !== "core") errors.push(`${courseLabelText} must be kind 'core'`);
        if (course.prerequisites.length > 0) {
          errors.push(`${courseLabelText} must have no prerequisites listed`);
        }
        if (titles.has(course.title.trim().toLowerCase())) {
          errors.push(`${courseLabelText} repeats an existing course title`);
        }
        errors.push(...objectiveIssues(courseLabelText, course));
        errors.push(
          ...sourceIssues(
            courseLabelText,
            course,
            toSet(ctx.libraryIds ?? []),
            toSet(ctx.researchUrls ?? []),
          ),
        );
      }
      return;
    }

    const id = change.course_id;
    if (id === undefined) {
      errors.push(`${label} needs course_id`);
      return;
    }
    if (!unstarted.has(id)) {
      errors.push(
        `${label} names course '${id}', which is not an unstarted course of this program`,
      );
    }
    if (touched.has(id))
      errors.push(`${label} names course '${id}' that another change already uses`);
    touched.add(id);

    if (change.op === "remove") {
      removals += 1;
      if (protectedIds.has(id)) errors.push(`${label} must not remove the capstone`);
      if (change.course !== undefined || change.after_position !== undefined) {
        errors.push(`${label} must only set course_id and reason`);
      }
      return;
    }

    // edit
    const changed = [change.title, change.goal, change.objectives, change.hours].some(
      (value) => value !== undefined,
    );
    if (!changed)
      errors.push(`${label} must change at least one of title, goal, objectives, hours`);
    if (change.course !== undefined) errors.push(`${label} must not set course`);
    if (change.title !== undefined && titles.has(change.title.trim().toLowerCase())) {
      errors.push(`${label} title repeats an existing course title`);
    }
    for (const objective of change.objectives ?? []) {
      if (!startsWithObjectiveVerb(objective)) {
        errors.push(
          `${label} objective "${objective.slice(0, 60)}" must start with an action verb`,
        );
      }
    }
  });

  if (ctx.courseCount + inserts - removals > DRAFT_MAX_COURSES) {
    errors.push(`the program would pass ${DRAFT_MAX_COURSES} courses`);
  }
  return errors;
}
