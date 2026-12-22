// Service layer: the Learn hub. Composes existing reads only (programs, topics, topic progress,
// the Today next-step glue and the library); nothing here writes or calls a model.
import { inArray, isNotNull } from "drizzle-orm";
import { describeTopicProgress } from "@/lib/next-step";
import { displaySubject } from "@/lib/subjects";
import type { PlanPendingTopic, PlanTodayInput, PlanTopic } from "@/lib/today-plan";
import { db } from "@/server/db/client";
import { programCourses, programs, sources } from "@/server/db/schema";
import { listLibrary, type LibraryEntry } from "@/server/services/library";
import { listOpenDrafts, type OpenDraft } from "@/server/services/program-drafts";
import { listBuildingProjects, type BuildingProject } from "@/server/services/projects";
import { listPrograms, type ProgramSummary } from "@/server/services/programs";
import { getTodayPlanInput } from "@/server/services/today";
import {
  listTopicProgress,
  listTopics,
  type TopicListItem,
  type TopicProgressRow,
} from "@/server/services/topics";

export type LearnItemKind = "program" | "companion" | "topic";

/** The learner's next move on a row. `detail` is the "Next: ..." line, `action` the button words. */
export type LearnNextStep = {
  action: string;
  detail: string | null;
  href: string;
};

export type LearnItem = {
  kind: LearnItemKind;
  id: string;
  title: string;
  /** /programs/<id> or /topics/<id>. */
  href: string;
  /** "4 courses", "7 modules", "No path yet". */
  detail: string;
  /** Courses (program) or modules (topic); 0 before a path exists. */
  total: number;
  /** Completed courses (program) or mastered modules (topic). */
  mastered: number;
  /** mastered / total, 0 when total is 0. */
  share: number;
  /** One line on where it stands: "In progress", "Mastered", "No sources yet". */
  status: string;
  tone: "busy" | "action" | "ready" | "idle";
  /** Null when nothing is left to do or there is nothing to press yet. */
  nextStep: LearnNextStep | null;
  /** Latest answer or edit; rows are sorted by this, newest first. */
  lastActiveAt: Date;
  /** Companion programs only: lessons watched out of all lessons. */
  watched?: { done: number; total: number };
};

export type BuildingPhase = "ingesting" | "needs-attention" | "ready-to-generate" | "generating";

/** A topic that is still being set up, shown in the "Being built" strip. */
export type BuildingItem = {
  /** Set for a topic; absent for a program draft (use `draftId`). */
  topicId?: string;
  /** Set for a program draft; absent for a topic. */
  draftId?: string;
  title: string;
  href: string;
  phase: BuildingPhase;
  /** "Reading example.com", "Ready to generate", or the source's error. */
  detail: string;
  /** Set when the topic is a course of a program. */
  programTitle: string | null;
  /** "draft" for a program draft, "project" for a project brief or review being built; "topic" (or absent) for a topic. */
  kind?: "topic" | "draft" | "project";
};

export type SuggestionEntry = {
  id: string;
  title: string;
  /** Canonical URL; clicking the suggestion puts it in the add box. */
  url: string;
  domain: string;
  kind: "article" | "youtube" | "pdf";
};

/** Approved library entries no topic uses yet, grouped by their first subject. */
export type Suggestion = {
  /** Normalized tag; null for entries with no subject. Show with `displaySubject`. */
  subject: string | null;
  entries: SuggestionEntry[];
};

export type LearnHub = {
  items: LearnItem[];
  counts: { all: number; programs: number; topics: number };
  building: BuildingItem[];
  /** At most SUGGESTION_LIMIT entries in total across all groups. */
  suggestions: Suggestion[];
};

export const SUGGESTION_LIMIT = 4;

export type LearnHubOptions = {
  clock?: () => Date;
  /** Pass the plan input Today already built so its reads are not repeated. */
  plan?: PlanTodayInput;
};

// ─── Reads ───────────────────────────────────────────────────────────────────

type SourceRow = {
  topicId: string;
  status: (typeof sources.$inferSelect)["status"];
  title: string | null;
  url: string | null;
  error: string | null;
};

const INGESTING = new Set<SourceRow["status"]>(["pending", "fetching", "chunking"]);

/** Today's plan enriches rows with next steps. Without it Learn still lists everything. */
async function readPlan(options: LearnHubOptions): Promise<PlanTodayInput | null> {
  if (options.plan) return options.plan;
  try {
    return await getTodayPlanInput(options.clock ? { clock: options.clock } : {});
  } catch (error) {
    console.error("[learn] skipped next steps:", error);
    return null;
  }
}

async function readCourseLinks(): Promise<{
  programCreatedAt: Map<string, Date>;
  topicProgram: Map<string, string>;
}> {
  const [programRows, courseRows] = await Promise.all([
    db.select({ id: programs.id, createdAt: programs.createdAt }).from(programs),
    db
      .select({ programId: programCourses.programId, topicId: programCourses.topicId })
      .from(programCourses)
      .where(isNotNull(programCourses.topicId)),
  ]);
  return {
    programCreatedAt: new Map(programRows.map((p) => [p.id, p.createdAt])),
    topicProgram: new Map(
      courseRows.flatMap((c) => (c.topicId ? [[c.topicId, c.programId] as const] : [])),
    ),
  };
}

async function readSources(topicIds: string[]): Promise<Map<string, SourceRow[]>> {
  const byTopic = new Map<string, SourceRow[]>();
  if (topicIds.length === 0) return byTopic;
  const rows = await db
    .select({
      topicId: sources.topicId,
      status: sources.status,
      title: sources.title,
      url: sources.url,
      error: sources.error,
    })
    .from(sources)
    .where(inArray(sources.topicId, topicIds));
  for (const row of rows) byTopic.set(row.topicId, [...(byTopic.get(row.topicId) ?? []), row]);
  return byTopic;
}

// ─── Composition ─────────────────────────────────────────────────────────────

type Context = {
  now: Date;
  topics: TopicListItem[];
  progress: Map<string, TopicProgressRow>;
  planTopics: Map<string, PlanTopic>;
  pending: Map<string, PlanPendingTopic>;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function lastActiveOf(topic: TopicListItem, ctx: Context): Date {
  return (
    ctx.planTopics.get(topic.id)?.lastActiveAt ??
    ctx.pending.get(topic.id)?.lastActiveAt ??
    topic.updatedAt
  );
}

const PENDING_NEXT_STEP: Record<PlanPendingTopic["status"], { action: string; detail: string }> = {
  "needs-sources": { action: "Add a source", detail: "No sources yet" },
  "needs-map": { action: "Open topic", detail: "Ready to generate" },
  generating: { action: "Open topic", detail: "Generating" },
  failed: { action: "Open topic", detail: "Generation failed" },
};

/** The same decision Today uses (`PlanTopic.step`), so Learn and Today never disagree. */
function topicNextStep(topic: TopicListItem, ctx: Context): LearnNextStep | null {
  const planned = ctx.planTopics.get(topic.id);
  if (planned) {
    return { action: planned.step.action, detail: planned.step.status, href: planned.step.href };
  }
  const waiting = ctx.pending.get(topic.id);
  if (waiting) return { ...PENDING_NEXT_STEP[waiting.status], href: `/topics/${topic.id}` };

  // Today could not plan this topic (or the plan failed to load): point at the current module.
  const current = ctx.progress.get(topic.id)?.current;
  return current
    ? {
        action: "Open module",
        detail: `Module ${current.position}: ${current.title}`,
        href: `/topics/${topic.id}/modules/${current.id}`,
      }
    : null;
}

function topicItem(topic: TopicListItem, ctx: Context): LearnItem {
  const row = ctx.progress.get(topic.id);
  const total = row?.moduleCount ?? 0;
  const mastered = row?.masteredCount ?? 0;
  const described = describeTopicProgress(
    {
      generationStatus: topic.generationStatus,
      sourceCount: topic.sourceCount,
      moduleCount: total,
      masteredCount: mastered,
      currentPosition: row?.current?.position ?? null,
      assessment: row?.assessment ?? null,
    },
    ctx.now,
  );
  return {
    kind: "topic",
    id: topic.id,
    title: topic.title,
    href: `/topics/${topic.id}`,
    detail: total > 0 ? plural(total, "module") : "No path yet",
    total,
    mastered,
    share: total > 0 ? mastered / total : 0,
    status: described.status,
    tone: described.tone,
    nextStep: topicNextStep(topic, ctx),
    lastActiveAt: lastActiveOf(topic, ctx),
  };
}

function programItem(
  program: ProgramSummary,
  links: { createdAt: Date; courseTopics: TopicListItem[] },
  ctx: Context,
): LearnItem {
  const { current, companion } = program;
  const courseTopic = current?.topicId
    ? links.courseTopics.find((t) => t.id === current.topicId)
    : undefined;

  let status = "Completed";
  let tone: LearnItem["tone"] = "ready";
  let nextStep: LearnNextStep | null = null;
  if (current) {
    const unit = companion ? "Section" : "Course";
    const label = `${unit} ${current.position}: ${current.title}`;
    if (current.state === "ready") {
      status = `Ready to start ${unit.toLowerCase()} ${current.position} of ${program.courseCount}`;
      tone = "action";
      nextStep = {
        action: `Start the ${unit.toLowerCase()}`,
        detail: label,
        href: `/programs/${program.id}`,
      };
    } else if (companion && current.state === "locked") {
      // Locked means lessons are still to watch (or the section before it is not started).
      status = `${unit} ${current.position} of ${program.courseCount}`;
      tone = "idle";
      nextStep = companion.nextLesson
        ? {
            action: "Watch the next lesson",
            detail: companion.nextLesson.title,
            href: `/programs/${program.id}`,
          }
        : { action: "Open the program", detail: label, href: `/programs/${program.id}` };
    } else {
      status = `${unit} ${current.position} of ${program.courseCount}`;
      tone = current.state === "locked" ? "idle" : "busy";
      const topicStep = courseTopic ? topicNextStep(courseTopic, ctx) : null;
      nextStep = topicStep
        ? { ...topicStep, detail: [label, topicStep.detail].filter(Boolean).join(". ") }
        : { action: "Open the program", detail: label, href: `/programs/${program.id}` };
      if (current.state === "in-progress") tone = "idle";
    }
  }

  const activity = [links.createdAt, ...links.courseTopics.map((t) => lastActiveOf(t, ctx))];
  return {
    kind: companion ? "companion" : "program",
    id: program.id,
    title: program.title,
    href: `/programs/${program.id}`,
    detail: plural(program.courseCount, companion ? "section" : "course"),
    // A companion's meter is lessons watched; an ordinary program's is courses completed.
    total: companion ? companion.lessonCount : program.courseCount,
    mastered: companion ? companion.watchedCount : program.completedCount,
    share: companion
      ? companion.lessonCount > 0
        ? companion.watchedCount / companion.lessonCount
        : 0
      : program.courseCount > 0
        ? program.completedCount / program.courseCount
        : 0,
    status,
    tone,
    nextStep,
    lastActiveAt: new Date(Math.max(...activity.map((d) => d.getTime()))),
    ...(companion
      ? { watched: { done: companion.watchedCount, total: companion.lessonCount } }
      : {}),
  };
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return null;
  }
}

function sourceLabel(source: SourceRow): string {
  return source.title?.trim() || hostOf(source.url) || "your source";
}

/** What is still being set up for a topic, or null when nothing is. */
function buildingFor(
  topic: TopicListItem,
  topicSources: SourceRow[],
  hasPath: boolean,
  programTitle: string | null,
): BuildingItem | null {
  const base = { topicId: topic.id, title: topic.title, href: `/topics/${topic.id}`, programTitle };
  const reading = topicSources.filter((s) => INGESTING.has(s.status));
  if (reading.length > 0) {
    const [first] = reading;
    const detail =
      reading.length === 1 && first
        ? `Reading ${sourceLabel(first)}`
        : `Reading ${plural(reading.length, "source")}`;
    return { ...base, phase: "ingesting", detail };
  }
  if (hasPath) return null;

  const ready = topicSources.some((s) => s.status === "ready");
  if (!ready) {
    const stuck = topicSources.find(
      (s) => s.status === "failed" || s.status === "needs_transcript",
    );
    return stuck
      ? { ...base, phase: "needs-attention", detail: stuck.error ?? "Needs your attention" }
      : null;
  }
  if (topic.generationStatus === "mapping" || topic.generationStatus === "pathing") {
    return { ...base, phase: "generating", detail: "Generating" };
  }
  if (topic.generationStatus === "failed") {
    return { ...base, phase: "needs-attention", detail: "Generation failed" };
  }
  return { ...base, phase: "ready-to-generate", detail: "Ready to generate" };
}

/** A program draft in the "Being built" strip. `topicId` carries the draft id. */
function draftBuilding(draft: OpenDraft): BuildingItem {
  const base = {
    draftId: draft.id,
    kind: "draft" as const,
    title: draft.title ?? `${displaySubject(draft.subject)} program`,
    href: `/programs/drafts/${draft.id}`,
    programTitle: null,
  };
  if (draft.status === "ready") {
    return { ...base, phase: "ready-to-generate", detail: "Program draft: ready to review" };
  }
  if (draft.status === "failed") {
    return { ...base, phase: "needs-attention", detail: draft.error ?? "Program draft failed" };
  }
  return { ...base, phase: "generating", detail: draft.stageLabel ?? "Drafting your program" };
}

/** A project brief being written or a submission being reviewed. Keyed by `href`, no topic id. */
function projectBuilding(project: BuildingProject): BuildingItem {
  return {
    kind: "project",
    title: project.title,
    href: project.href,
    phase: project.phase,
    detail: project.detail,
    programTitle: project.programTitle,
  };
}

/** Entries no topic uses yet, first SUGGESTION_LIMIT of them, grouped by their first subject. */
export function groupSuggestions(entries: LibraryEntry[]): Suggestion[] {
  const unused = entries.filter((entry) => entry.usedInTopics === 0).slice(0, SUGGESTION_LIMIT);
  const groups = new Map<string | null, SuggestionEntry[]>();
  for (const entry of unused) {
    const subject = entry.subjects[0] ?? null;
    groups.set(subject, [
      ...(groups.get(subject) ?? []),
      { id: entry.id, title: entry.title, url: entry.url, domain: entry.domain, kind: entry.kind },
    ]);
  }
  return [...groups].map(([subject, group]) => ({ subject, entries: group }));
}

async function readSuggestions(): Promise<Suggestion[]> {
  return groupSuggestions(await listLibrary({ status: "approved" }));
}

export async function getLearnHub(options: LearnHubOptions = {}): Promise<LearnHub> {
  const now = (options.clock ?? (() => new Date()))();
  const [plan, topics, progress, programList, links, suggestions] = await Promise.all([
    readPlan(options),
    listTopics(),
    listTopicProgress(),
    listPrograms(),
    readCourseLinks(),
    readSuggestions(),
  ]);
  const topicSources = await readSources(topics.map((t) => t.id));

  const ctx: Context = {
    now,
    topics,
    progress,
    planTopics: new Map((plan?.topics ?? []).map((t) => [t.topicId, t])),
    pending: new Map((plan?.pending ?? []).map((t) => [t.topicId, t])),
  };
  const programTitles = new Map(programList.map((p) => [p.id, p.title]));

  const courseTopicsOf = new Map<string, TopicListItem[]>();
  const standalone: TopicListItem[] = [];
  for (const topic of topics) {
    const programId = links.topicProgram.get(topic.id);
    if (programId) courseTopicsOf.set(programId, [...(courseTopicsOf.get(programId) ?? []), topic]);
    else standalone.push(topic);
  }

  const items = [
    ...programList.map((program) =>
      programItem(
        program,
        {
          createdAt: links.programCreatedAt.get(program.id) ?? now,
          courseTopics: courseTopicsOf.get(program.id) ?? [],
        },
        ctx,
      ),
    ),
    ...standalone.map((topic) => topicItem(topic, ctx)),
  ].sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());

  const building = topics
    .flatMap((topic) => {
      const programId = links.topicProgram.get(topic.id);
      const item = buildingFor(
        topic,
        topicSources.get(topic.id) ?? [],
        (progress.get(topic.id)?.moduleCount ?? 0) > 0,
        programId ? (programTitles.get(programId) ?? null) : null,
      );
      return item ? [{ item, at: lastActiveOf(topic, ctx) }] : [];
    })
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map(({ item }) => item);

  const draftItems = (await listOpenDrafts()).map(draftBuilding);
  const projectItems = (await listBuildingProjects()).map(projectBuilding);
  building.unshift(...projectItems, ...draftItems);

  const programCount = items.filter((i) => i.kind !== "topic").length;
  return {
    items,
    counts: { all: items.length, programs: programCount, topics: items.length - programCount },
    building,
    suggestions,
  };
}
