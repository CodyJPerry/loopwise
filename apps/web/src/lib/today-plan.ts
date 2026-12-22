// "What do I do now?" as a pure decision. The Today page hands this the review queue, each
// topic's next step and the concepts that need work, and gets back at most three ordered steps
// with a minutes estimate. Order: due review first (it is cheapest while the memory is fresh),
// then one step forward in the most recently active topic, then one refresher, then a course to
// start, then a program draft or plan check waiting for the owner, then a course project; after
// those, up to two "watch next" lessons for active course companions. A project that is the only
// thing keeping the next course locked ranks right after review instead. No database and no
// clock reads: callers pass `now` and the evidence. Copy rules: no dashes as punctuation, and an
// assessment is "Not Yet", never "fail".
import type { PlanCompanion } from "@/lib/companion";
import { plural } from "@/lib/format";
import type { NextStep } from "@/lib/next-step";
import type { ProjectState, TodayProject } from "@/lib/project-view";
import { minutesLabel, nextReviewDay, refresherHref, reviewHref } from "@/lib/review";
import { displaySubject } from "@/lib/subjects";
import { formatWait } from "@/server/progress/rules";

// ─── Input ───────────────────────────────────────────────────────────────────

export type PlanReview = {
  /** Concepts due today (capped by the daily limit, like the review page). */
  dueCount: number;
  /** Rounded minutes for the questions a session would reuse. */
  estimatedMinutes: number;
  /** A session already started and not finished. */
  openSessionId: string | null;
  /** The soonest review after today. */
  nextDueAt: Date | null;
  /** Concepts that have joined the schedule. */
  enrolledCount: number;
};

export type PlanNeedsWork = {
  conceptName: string;
  topicId: string;
  topicTitle: string;
  moduleId: string;
  moduleTitle: string;
};

export type PlanTopic = {
  topicId: string;
  title: string;
  /** Latest answer in the topic, falling back to when the topic was last edited. */
  lastActiveAt: Date;
  moduleId: string;
  modulePosition: number;
  moduleCount: number;
  moduleTitle: string;
  /** From `decideNextStep` for the topic's current module. */
  step: Pick<NextStep, "kind" | "status" | "action" | "href" | "lesson">;
  /** When a Not Yet retake opens, if the module is cooling down. */
  retakeAvailableAt: Date | null;
  /** Set when the topic is a course: the program's title, the course number and the total. */
  program?: { title: string; position: number; count: number };
};

/** Why a topic has no current module yet. A fully mastered topic is not pending. */
export type PendingStatus = "generating" | "needs-sources" | "needs-map" | "failed";

/** A topic with no current module: still being built, or waiting on the learner. */
export type PlanPendingTopic = {
  topicId: string;
  title: string;
  lastActiveAt: Date;
  status: PendingStatus;
};

/** A course that is unlocked and not started yet. */
export type PlanStartableCourse = {
  programId: string;
  programTitle: string;
  courseId: string;
  position: number;
  courseCount: number;
  title: string;
  /**
   * A section of a companion program: it starts from the course outline with no library pick,
   * and is named "Section n" like the companion gate.
   */
  companion?: boolean;
};

/** A program draft Claude finished, waiting for the owner to review and create it. */
export type PlanDraft = {
  draftId: string;
  /** Normalized subject ("machine-learning"). */
  subject: string;
  /** The drafted program title, when the draft has one. */
  title: string | null;
};

/** A finished check of a drafted program's plan, waiting for Accept or Dismiss. */
export type PlanReplan = {
  replanId: string;
  programId: string;
  programTitle: string;
  /** 0 means the check found nothing to change. */
  changeCount: number;
};

export type PlanTodayInput = {
  now: Date;
  timezone: string;
  review: PlanReview;
  needsWork: PlanNeedsWork[];
  topics: PlanTopic[];
  /** Topics with no current module. Shown only when no topic has a next step. */
  pending?: PlanPendingTopic[];
  /** Courses ready to start, in the order to offer them. Only the first becomes a step. */
  startableCourses?: PlanStartableCourse[];
  /**
   * Companion programs that still have an unwatched lesson, most recently touched first. Only
   * active ones (touched in the last `COMPANION_ACTIVE_DAYS`, or the only one) get a step.
   */
  companions?: PlanCompanion[];
  /** Ready program drafts. Only the first becomes a step. */
  drafts?: PlanDraft[];
  /** Ready plan checks. Only the first becomes a step. */
  replans?: PlanReplan[];
  /** Course projects of ordinary programs. At most one becomes a step. */
  projects?: TodayProject[];
};

// ─── Output ──────────────────────────────────────────────────────────────────

export type TodayStepKind =
  | "review"
  | "continue"
  | "refresher"
  | "start-course"
  | "review-draft"
  | "review-replan"
  | "project"
  | "watch-lesson"
  | "add-topic";

export type TodayStep = {
  kind: TodayStepKind;
  title: string;
  detail: string;
  /** Whole minutes. 0 for add-topic and for a step that is only waiting (no button). */
  minutes: number;
  /** Null when there is nothing to press yet (a retake still cooling down). */
  href: string | null;
  actionLabel: string | null;
  /**
   * watch-lesson only: `href` is the lesson's page on the course site (external), and this is the
   * lesson to mark watched from Today.
   */
  watch?: { lessonId: string; lessonTitle: string };
  /** Overrides the step kind's label ("Final project" for a companion's final project). */
  kindLabel?: string;
};

export type TodayPlan = {
  /** "Saturday evening". */
  dayLabel: string;
  /** "About 14 minutes on the agenda." or "All caught up." */
  headline: string;
  subline: string;
  /** At most 3, then up to `MAX_WATCH_STEPS` watch-lesson steps. */
  steps: TodayStep[];
  /** Sum of the steps' minutes. */
  totalMinutes: number;
  /** Nothing is due and nothing is open. */
  caughtUp: boolean;
};

// ─── Minute estimates for a "continue" step, by the topic's next step ───────

const CONTINUE_MINUTES: Record<NextStep["kind"], number> = {
  study: 12,
  practise: 10,
  assess: 20,
  "resume-assessment": 15,
  "wait-assessment": 1,
  retake: 20,
  prescription: 10,
  // Only reached once the cooldown is over: what is left of the prescription.
  "wait-retake": 10,
  // A lesson uses its own estimate; with no lesson to open this is only a look at the module.
  read: 1,
};
const REFRESHER_MINUTES = 5;
const START_COURSE_MINUTES = 5;
const REVIEW_DRAFT_MINUTES = 10;
const REVIEW_REPLAN_MINUTES = 3;
const NO_CHANGES_MINUTES = 1;
const PROJECT_MINUTES = 30;
const PROJECT_REVIEW_MINUTES = 5;
const PROJECT_RETRY_MINUTES = 2;

/** The start-course button for a companion section, which the subline also names as a section. */
const START_SECTION_LABEL = "Start section";

/** Watch-lesson steps come after the other steps, one per companion program. */
export const MAX_WATCH_STEPS = 2;
/** A companion program touched within this many days counts as active. */
export const COMPANION_ACTIVE_DAYS = 14;
const DAY_MS = 86_400_000;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** "Saturday evening": the weekday and part of day for `now` in `timeZone`. */
export function dayLabel(now: Date, timeZone: string): string {
  const weekday = new Intl.DateTimeFormat("en", { timeZone, weekday: "long" }).format(now);
  const hour = Number(
    new Intl.DateTimeFormat("en", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now),
  );
  const part = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
  return `${weekday} ${part}`;
}

function reviewStep(review: PlanReview): TodayStep | null {
  const resuming = review.openSessionId !== null;
  if (review.dueCount === 0 && !resuming) return null;
  const minutes = Math.max(1, Math.round(review.estimatedMinutes));
  const how = `${capitalize(minutesLabel(minutes))}. Questions you have already seen, so there is nothing to wait for.`;
  return {
    kind: "review",
    title: resuming ? "Finish your review" : `Review ${plural(review.dueCount, "concept")}`,
    detail: resuming ? `A session is open. ${how}` : how,
    minutes,
    href: reviewHref({ sessionId: review.openSessionId ?? undefined }),
    actionLabel: resuming ? "Resume" : "Start",
  };
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Titles name the module, because the topic is already in the detail line. */
function continueTitle(
  kind: NextStep["kind"],
  moduleTitle: string,
  lesson?: NextStep["lesson"],
): string {
  switch (kind) {
    case "read":
      return lesson
        ? `Read Lesson ${lesson.position}: ${lesson.title}`
        : `Open the ${moduleTitle} lessons`;
    case "study":
      return `Study ${moduleTitle}`;
    case "practise":
      return `Practise ${moduleTitle}`;
    case "assess":
      return `Take the ${moduleTitle} assessment`;
    case "resume-assessment":
      return `Finish the ${moduleTitle} assessment`;
    case "wait-assessment":
      return `Your ${moduleTitle} assessment is being written`;
    case "retake":
      return `Retake the ${moduleTitle} assessment`;
    case "wait-retake":
      return `Get ready to retake the ${moduleTitle} assessment`;
    case "prescription":
      return `Work through your ${moduleTitle} prescription`;
  }
}

/** The topic whose step to show: the most recently active one that has something to press. */
function pickTopic(topics: PlanTopic[], now: Date): PlanTopic | null {
  const recent = topics.toSorted((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());
  return recent.find((t) => !isCoolingDown(t, now)) ?? recent[0] ?? null;
}

/**
 * A wait-retake step with no usable open time counts as waiting too: with nothing to press and no
 * time to name, it must never show a button. Only a retake whose time has passed is actionable.
 */
const isCoolingDown = (t: PlanTopic, now: Date): boolean =>
  t.step.kind === "wait-retake" &&
  (t.retakeAvailableAt === null || t.retakeAvailableAt.getTime() > now.getTime());

function continueStep(topic: PlanTopic, now: Date): TodayStep {
  const place = `${topic.title}, module ${topic.modulePosition} of ${topic.moduleCount}`;
  const where = topic.program
    ? `${topic.program.title} · Course ${topic.program.position} of ${topic.program.count}. ${place}`
    : place;
  if (isCoolingDown(topic, now)) {
    const title =
      topic.retakeAvailableAt === null
        ? "Your retake is not open yet"
        : `Retake opens in ${formatWait(topic.retakeAvailableAt.getTime() - now.getTime())}`;
    return {
      kind: "continue",
      title,
      detail: `${where}: ${topic.moduleTitle}. Come back then.`,
      minutes: 0,
      href: null,
      actionLabel: null,
    };
  }
  return {
    kind: "continue",
    title: continueTitle(topic.step.kind, topic.moduleTitle, topic.step.lesson),
    detail: `${where}. ${topic.step.status}.`,
    minutes: topic.step.lesson?.minutes ?? CONTINUE_MINUTES[topic.step.kind],
    href: topic.step.href,
    actionLabel: topic.step.action,
  };
}

/** One refresher: the module with the most needs-work concepts (the first one on a tie). */
function refresherStep(needsWork: PlanNeedsWork[]): TodayStep | null {
  if (needsWork.length === 0) return null;
  const byModule = new Map<string, PlanNeedsWork[]>();
  for (const c of needsWork) byModule.set(c.moduleId, [...(byModule.get(c.moduleId) ?? []), c]);
  const group = [...byModule.values()].reduce((best, g) => (g.length > best.length ? g : best));
  const first = group[0]!;
  const names = group.map((c) => c.conceptName);
  const named =
    names.length <= 2
      ? names.join(" and ")
      : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
  return {
    kind: "refresher",
    title: `Refresh ${first.moduleTitle}`,
    detail: `${named} ${names.length === 1 ? "needs" : "need"} work in ${first.topicTitle}. Re-read the passages, then practise.`,
    minutes: REFRESHER_MINUTES,
    href: refresherHref(first.topicId, first.moduleId),
    actionLabel: "Open refresher",
  };
}

/** The next unlocked course, to be started by picking sources from the library. */
function startCourseStep(courses: PlanStartableCourse[]): TodayStep | null {
  const course = courses[0];
  if (!course) return null;
  return {
    kind: "start-course",
    title: course.companion
      ? `Start Section ${course.position}: ${course.title}`
      : `Start Course ${course.position}: ${course.title}`,
    detail: course.companion
      ? `${course.programTitle} · every lesson watched, ready to study`
      : `${course.programTitle} · pick sources from your library`,
    minutes: START_COURSE_MINUTES,
    href: `/programs/${course.programId}?start=${course.courseId}`,
    actionLabel: course.companion ? START_SECTION_LABEL : "Start course",
  };
}

/** The first ready program draft: read the goal and courses, edit, then create the program. */
function reviewDraftStep(drafts: PlanDraft[]): TodayStep | null {
  const draft = drafts[0];
  if (!draft) return null;
  const named = draft.title ? `${draft.title} is drafted. ` : "";
  return {
    kind: "review-draft",
    title: `Review your ${displaySubject(draft.subject)} program draft`,
    detail: `${named}Check the goal, the courses and their sources, then create the program.`,
    minutes: REVIEW_DRAFT_MINUTES,
    href: `/programs/drafts/${draft.draftId}`,
    actionLabel: "Review draft",
  };
}

/** The first ready plan check: accept or dismiss its changes on the program page. */
function reviewReplanStep(replans: PlanReplan[]): TodayStep | null {
  const replan = replans[0];
  if (!replan) return null;
  const href = `/programs/${replan.programId}#plan-check`;
  if (replan.changeCount === 0) {
    return {
      kind: "review-replan",
      title: `${replan.programTitle}: no changes needed`,
      detail: "The plan check after your last course found nothing to change. Open it to close it.",
      minutes: NO_CHANGES_MINUTES,
      href,
      actionLabel: "Open check",
    };
  }
  return {
    kind: "review-replan",
    title: `Suggested changes to ${replan.programTitle}`,
    detail: `${plural(replan.changeCount, "change")} to the courses you have not started, from how your last course went.`,
    minutes: REVIEW_REPLAN_MINUTES,
    href,
    actionLabel: "Review changes",
  };
}

// ─── Course projects ─────────────────────────────────────────────────────────

/** Nothing to press while a brief is written or a review runs; Learn's Being built shows those. */
const PROJECT_WAITING: ReadonlySet<ProjectState> = new Set(["generating", "in-review"]);

const mostRecent = (projects: TodayProject[]): TodayProject | null =>
  projects.toSorted((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime())[0] ?? null;

/**
 * Every module is mastered and only the project keeps the course from completing. A companion's
 * final project never blocks (the companion gate ignores it). A course with
 * no topic counts as mastered, so it blocks only once the owner started its project (a brief was
 * asked for); a plain unstarted course is the start-course step's job.
 */
const isBlocking = (p: TodayProject): boolean =>
  !p.companionFinal &&
  p.modulesMastered &&
  p.state !== "met" &&
  !PROJECT_WAITING.has(p.state) &&
  (p.hasTopic || p.state !== "no-brief");

/**
 * Has a brief to work on (or a failed press to retry), and is not Met yet. A companion's final
 * project also counts before its brief: it never blocks, so this is the only way Today offers it.
 */
const isWorkable = (p: TodayProject): boolean =>
  (p.companionFinal && p.state === "no-brief") ||
  p.state === "brief-ready" ||
  p.state === "not-yet" ||
  p.state === "brief-failed" ||
  p.state === "review-failed";

export const FINAL_PROJECT_LABEL = "Final project";

export type ProjectPick = { project: TodayProject; slot: "early" | "late"; review: boolean };

/**
 * The one project step, if any. A blocking project ranks right after review (it unlocks the next
 * course); its own unopened review stands in for it there. Otherwise an unopened review, then the
 * most recent workable project, take the slot after the plan check.
 */
export function pickProject(projects: TodayProject[]): ProjectPick | null {
  const review = mostRecent(projects.filter((p) => p.unviewedReview));
  const blocking = mostRecent(projects.filter(isBlocking));
  if (blocking) {
    const ownReview = review?.courseId === blocking.courseId;
    return { project: ownReview ? review! : blocking, slot: "early", review: ownReview };
  }
  if (review) return { project: review, slot: "late", review: true };
  const workable = mostRecent(projects.filter(isWorkable));
  return workable ? { project: workable, slot: "late", review: false } : null;
}

function projectStep({ project: p, slot, review }: ProjectPick): TodayStep {
  const final = p.companionFinal;
  const name = p.title ?? (final ? p.programTitle : p.courseTitle);
  // A companion's final project belongs to the whole program, not its last section.
  const where = final ? p.programTitle : `${p.programTitle} · ${p.courseTitle}`;
  const capstone = p.kind === "capstone";
  const stories = `${p.requiredMet} of ${plural(p.requiredTotal, "required story", "required stories")} met`;
  const base = {
    kind: "project" as const,
    href: p.href,
    ...(final ? { kindLabel: FINAL_PROJECT_LABEL } : {}),
  };
  if (review) {
    return {
      ...base,
      title: `Your project review is ready: ${name}`,
      detail:
        p.state === "met"
          ? `${where}. Met: all required stories.`
          : `${where}. Not Yet: ${stories}. See what to improve, then resubmit.`,
      minutes: PROJECT_REVIEW_MINUTES,
      actionLabel: "Open review",
    };
  }
  const title = final
    ? `Work on your final project: ${name}`
    : capstone
      ? `Work on your capstone: ${name}`
      : `Build your course project: ${name}`;
  // A companion final project never takes the early slot (it gates nothing).
  const why =
    slot === "early" && !final
      ? capstone
        ? "Every module is mastered; the capstone is what completes the program."
        : "Every module is mastered; the project is what opens the next course."
      : null;
  const lead = why ? `${where}. ${why}` : `${where}.`;
  switch (p.state) {
    case "no-brief":
      return {
        ...base,
        title,
        detail: `${lead} Get the project brief to start.`,
        minutes: PROJECT_RETRY_MINUTES,
        actionLabel: "Open project",
      };
    case "brief-failed":
      return {
        ...base,
        title,
        detail: `${lead} The brief could not be written; open the project to try again.`,
        minutes: PROJECT_RETRY_MINUTES,
        actionLabel: "Open project",
      };
    case "review-failed":
      return {
        ...base,
        title,
        detail: `${lead} The last review could not finish; open the project to try again.`,
        minutes: PROJECT_RETRY_MINUTES,
        actionLabel: "Open project",
      };
    case "not-yet":
      return {
        ...base,
        title,
        detail: `${lead} Not Yet: ${stories}. Improve your solution and resubmit.`,
        minutes: PROJECT_MINUTES,
        actionLabel: "Improve solution",
      };
    default:
      return {
        ...base,
        title,
        detail: `${lead} Your brief is ready.`,
        minutes: PROJECT_MINUTES,
        actionLabel: "Open project",
      };
  }
}

/**
 * The next lesson to watch in each active companion program, most recently touched first. With a
 * single companion program it is always active; with several, only those touched lately.
 */
function watchSteps(companions: PlanCompanion[], now: Date): TodayStep[] {
  const withLesson = companions.filter((c) => c.nextLesson !== null);
  const cutoff = now.getTime() - COMPANION_ACTIVE_DAYS * DAY_MS;
  const active =
    withLesson.length === 1
      ? withLesson
      : withLesson.filter((c) => c.lastActiveAt.getTime() >= cutoff);
  return active
    .toSorted((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime())
    .slice(0, MAX_WATCH_STEPS)
    .map((c) => {
      const lesson = c.nextLesson!;
      return {
        kind: "watch-lesson",
        title: `Watch next: ${lesson.title}`,
        detail: `${c.programTitle} · Section ${lesson.sectionPosition}`,
        minutes: lesson.minutes ?? 0,
        href: lesson.url,
        actionLabel: "Watch",
        watch: { lessonId: lesson.id, lessonTitle: lesson.title },
      };
    });
}

/** A topic that has no module to continue yet: say what is happening or what it needs. */
function pendingStep(topic: PlanPendingTopic): TodayStep {
  const open = `/topics/${topic.topicId}`;
  switch (topic.status) {
    case "generating":
      return {
        kind: "continue",
        title: `${topic.title} is being prepared`,
        detail: "Loopwise is building the concept map and path. Check back in a few minutes.",
        minutes: 0,
        href: null,
        actionLabel: null,
      };
    case "needs-sources":
      return {
        kind: "continue",
        title: `Add a source to ${topic.title}`,
        detail: "A topic needs something to learn from before it can become a path.",
        minutes: 3,
        href: open,
        actionLabel: "Open topic",
      };
    case "needs-map":
      return {
        kind: "continue",
        title: `Build the path for ${topic.title}`,
        detail: "Your sources are ready. Generate the concept map and learning path.",
        minutes: 2,
        href: open,
        actionLabel: "Open topic",
      };
    case "failed":
      return {
        kind: "continue",
        title: `Try ${topic.title} again`,
        detail: "The last attempt to build the map did not finish. Open the topic to retry.",
        minutes: 2,
        href: open,
        actionLabel: "Open topic",
      };
  }
}

const pickPending = (pending: PlanPendingTopic[]): PlanPendingTopic | null =>
  pending.toSorted((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime())[0] ?? null;

/** Adding content lives in Learn; Today only points there. The page renders this as a panel. */
const ADD_TOPIC: TodayStep = {
  kind: "add-topic",
  title: "Nothing on the agenda yet",
  detail: "Add a link, a file, some pasted text or a subject in Learn, and its first steps land here.",
  minutes: 0,
  href: "/learn",
  actionLabel: "Add something to learn",
};

function subline(
  steps: TodayStep[],
  topicTitle: string | null,
  project: ProjectPick | null,
): string {
  const watch = steps.some((s) => s.kind === "watch-lesson");
  // The cap may have dropped the project step; only a shown step is named.
  const shown = project && steps.some((s) => s.kind === "project") ? project : null;
  const withoutWatch = sublineWithoutWatch(steps, topicTitle, shown);
  if (!watch) return withoutWatch ?? "A short refresher for what slipped.";
  return withoutWatch === null
    ? "The next lesson of your course is ready to watch."
    : `${withoutWatch} Then watch the next lesson.`;
}

/** A late project step comes last before watching, so it closes the sentence. */
function sublineWithoutWatch(
  steps: TodayStep[],
  topicTitle: string | null,
  project: ProjectPick | null,
): string | null {
  const base = sublineWithoutProjectLate(steps, topicTitle, project);
  if (project?.slot !== "late") return base;
  if (project.review) {
    return base === null ? "Your project review is ready." : `${base} Then open your project review.`;
  }
  const what = project.project.companionFinal ? "your final project" : "your project";
  return base === null
    ? `${what.charAt(0).toUpperCase()}${what.slice(1)} is ready to work on.`
    : `${base} Then work on ${what}.`;
}

/** Program drafts and plan checks come after starting a course. */
function sublineWithoutProjectLate(
  steps: TodayStep[],
  topicTitle: string | null,
  project: ProjectPick | null,
): string | null {
  const base = sublineWithoutPlanning(steps, topicTitle, project);
  const waiting = [
    steps.some((s) => s.kind === "review-draft") ? "your program draft" : null,
    steps.some((s) => s.kind === "review-replan") ? "the suggested plan changes" : null,
  ].filter((w): w is string => w !== null);
  if (waiting.length === 0) return base;
  const what = waiting.join(" and ");
  // "your program draft" is singular; "the suggested plan changes", or both, are plural.
  const verb = waiting.length === 1 && waiting[0] === "your program draft" ? "is" : "are";
  return base === null
    ? `${capitalize(what)} ${verb} ready to review.`
    : `${base} Then review ${what}.`;
}

function sublineWithoutPlanning(
  steps: TodayStep[],
  topicTitle: string | null,
  project: ProjectPick | null,
): string | null {
  const base = sublineWithEarlyProject(steps, topicTitle, project);
  const course = steps.find((s) => s.kind === "start-course");
  if (!course) return base;
  if (course.actionLabel === START_SECTION_LABEL) {
    return base === null
      ? "Your next section is ready to study."
      : `${base} Then start your next section.`;
  }
  return base === null
    ? "Your next course is ready to start."
    : `${base} Then start your next course.`;
}

/** A blocking project sits right after review; say why it matters, whatever else is planned. */
function sublineWithEarlyProject(
  steps: TodayStep[],
  topicTitle: string | null,
  project: ProjectPick | null,
): string | null {
  const base = sublineWithoutCourse(steps, topicTitle);
  if (project?.slot !== "early") return base;
  const note = project.review
    ? "Your project review is ready, and it decides whether the course is done."
    : project.project.kind === "capstone"
      ? "Your capstone is what completes the program."
      : "Your project is what opens the next course.";
  if (base === null) return note;
  // The project step sits right after review: name it after the review sentence, else first.
  return steps.some((s) => s.kind === "review") ? `${base} ${note}` : `${note} ${base}`;
}

function sublineWithoutCourse(steps: TodayStep[], topicTitle: string | null): string | null {
  const has = (kind: TodayStepKind) => steps.some((s) => s.kind === kind && s.minutes > 0);
  const review = has("review");
  const forward = has("continue");
  const refresher = has("refresher");
  const topic = topicTitle ?? "your topic";
  if (review && forward && refresher) {
    return `Review first while it is cheap, then one step forward in ${topic}, then a refresher.`;
  }
  if (review && forward)
    return `Review first while it is cheap, then one step forward in ${topic}.`;
  if (review && refresher)
    return "Review first while it is cheap, then a refresher for what slipped.";
  if (review) return "A short review keeps what you have learned from fading.";
  if (forward && refresher) return `One step forward in ${topic}, then a refresher.`;
  if (forward) return `One step forward in ${topic}.`;
  if (refresher) return "A short refresher for what slipped.";
  return null;
}

// ─── The plan ────────────────────────────────────────────────────────────────

/**
 * Whether the learner has anything set up at all: a topic with a module to continue, or concepts
 * enrolled for review. Without either, Today has nothing to plan and only points to Learn.
 */
export const hasLearning = (input: PlanTodayInput): boolean =>
  input.topics.length > 0 || input.review.enrolledCount > 0 || (input.companions?.length ?? 0) > 0;

export function planToday(input: PlanTodayInput): TodayPlan {
  const { now, timezone } = input;
  const day = dayLabel(now, timezone);

  const topic = pickTopic(input.topics, now);
  // A topic still being built only stands in when no topic has a next step.
  const pending = topic ? null : pickPending(input.pending ?? []);
  const forward = topic ? continueStep(topic, now) : pending ? pendingStep(pending) : null;
  const forwardTitle = topic?.title ?? pending?.title ?? null;
  const project = pickProject(input.projects ?? []);
  const early = project?.slot === "early" ? projectStep(project) : null;
  const late = project?.slot === "late" ? projectStep(project) : null;
  const candidates = [
    reviewStep(input.review),
    early,
    forward,
    refresherStep(input.needsWork),
    startCourseStep(input.startableCourses ?? []),
    reviewDraftStep(input.drafts ?? []),
    reviewReplanStep(input.replans ?? []),
    late,
  ].filter((s): s is TodayStep => s !== null);
  const watching = watchSteps(input.companions ?? [], now);
  const totalMinutes = candidates.reduce((sum, s) => sum + s.minutes, 0);

  // A lesson to watch is always something to do, even when its length is unknown (0 minutes).
  if (totalMinutes > 0 || watching.length > 0) {
    const steps = [...candidates.slice(0, 3), ...watching];
    const minutes = steps.reduce((sum, s) => sum + s.minutes, 0);
    return {
      dayLabel: day,
      headline:
        minutes > 0
          ? `About ${plural(minutes, "minute")} on the agenda.`
          : "A lesson to watch is on the agenda.",
      subline: subline(steps, forwardTitle, project),
      steps,
      totalMinutes: minutes,
      caughtUp: false,
    };
  }

  // Nothing to do now: either a retake is cooling down, or there is nothing at all.
  const waiting = candidates.find((s) => s.kind === "continue");
  if (waiting && pending?.status === "generating") {
    return {
      dayLabel: day,
      headline: "Getting things ready.",
      subline: `${waiting.title}.`,
      steps: [waiting, ADD_TOPIC],
      totalMinutes: 0,
      caughtUp: false,
    };
  }
  if (waiting) {
    return {
      dayLabel: day,
      headline: "All caught up for now.",
      subline: `${waiting.title}.`,
      steps: [waiting, ADD_TOPIC],
      totalMinutes: 0,
      caughtUp: true,
    };
  }
  if (!hasLearning(input)) {
    return {
      dayLabel: day,
      headline: "Nothing on the agenda yet.",
      subline: ADD_TOPIC.detail,
      steps: [ADD_TOPIC],
      totalMinutes: 0,
      caughtUp: true,
    };
  }
  const next = input.review.nextDueAt;
  return {
    dayLabel: day,
    headline: "All caught up.",
    subline: next
      ? `Nothing is due. Your next review is ${nextReviewDay(next, now, timezone)}.`
      : "Nothing is due. Start something new in Learn to keep going.",
    steps: [ADD_TOPIC],
    totalMinutes: 0,
    caughtUp: true,
  };
}
