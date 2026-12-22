import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { ProgramDraft, ProgramReplan, ProgramResearch } from "contracts";
import type { DraftIntake, DraftRedraft } from "@/lib/program-draft";
import type { BundleFile, RepoManifest } from "@/server/projects/types";
import type { ProjectBrief, ProjectReview } from "contracts";

// ─── Enums ────────────────────────────────────────────────────────────────────

export const depthEnum = pgEnum("depth", ["skim", "learn", "master"]);
export const generationStatusEnum = pgEnum("generation_status", [
  "idle",
  "mapping",
  "pathing",
  "ready",
  "failed",
]);
export const quizStatusEnum = pgEnum("quiz_status", ["none", "generating", "ready", "failed"]);
export const sourceTypeEnum = pgEnum("source_type", [
  "article",
  "youtube",
  "pdf",
  "text",
  "capture",
]);
export const sourceOriginEnum = pgEnum("source_origin", ["url", "upload", "paste", "extension"]);
export const sourceStatusEnum = pgEnum("source_status", [
  "pending",
  "fetching",
  "needs_transcript",
  "chunking",
  "ready",
  "failed",
]);
export const anchorKindEnum = pgEnum("anchor_kind", [
  "time",
  "page",
  "heading",
  "paragraph",
  "section",
]);
export const edgeKindEnum = pgEnum("edge_kind", ["prerequisite", "related", "contrasts"]);
export const activityModeEnum = pgEnum("activity_mode", [
  "quiz",
  "project",
  "teach_back",
  "predict",
  "find_bug",
  "misconception",
  "synthesis",
  "assessment",
]);
/** Why a practice set was generated. */
export const practiceSetReasonEnum = pgEnum("practice_set_reason", [
  "targeted",
  "prescription",
  // Milestone 4: a module's needs-work concepts, and concepts whose reusable review items ran out.
  "refresher",
  "review",
]);
export type PracticeSetReason = (typeof practiceSetReasonEnum.enumValues)[number];
/** Lifecycle of a generated artifact (practice set, study guide). */
export const artifactStatusEnum = pgEnum("artifact_status", ["generating", "ready", "failed"]);
export const assessmentStatusEnum = pgEnum("assessment_status", [
  "generating",
  "in_progress",
  "passed",
  "not_yet",
  "failed",
]);

export const libraryStatusEnum = pgEnum("library_status", [
  "proposed",
  "approved",
  "rejected",
  "archived",
]);
/** `research` is reserved for the research agent; nothing writes it yet. */
export const libraryOriginEnum = pgEnum("library_origin", ["owner", "starter_pack", "research"]);
export const libraryKindEnum = pgEnum("library_kind", ["article", "youtube", "pdf"]);

export const draftStatusEnum = pgEnum("draft_status", [
  "queued",
  "researching",
  "drafting",
  "ready",
  "failed",
  "accepted",
  "discarded",
]);
export const replanStatusEnum = pgEnum("replan_status", [
  "queued",
  "running",
  "ready",
  "failed",
  "accepted",
  "dismissed",
]);

export const projectDifficultyEnum = pgEnum("project_difficulty", [
  "newbie",
  "junior",
  "intermediate",
  "advanced",
  "guru",
]);
export const projectStatusEnum = pgEnum("project_status", ["generating", "ready", "failed"]);
export const submissionStatusEnum = pgEnum("submission_status", [
  "queued",
  "fetching",
  "reviewing",
  "ready",
  "failed",
]);

export const programDepthEnum = pgEnum("program_depth", ["overview", "working", "deep"]);
/** Reserved for the one-click transcript import; nothing writes anything but `pending` yet. */
export const lessonTranscriptStatusEnum = pgEnum("lesson_transcript_status", [
  "pending",
  "captured",
  "needs_transcript",
  "failed",
]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ─── Topics and sources ───────────────────────────────────────────────────────

export const learningTopics = pgTable(
  "learning_topics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    depth: depthEnum("depth").notNull().default("learn"),
    goal: text("goal"),
    generationStatus: generationStatusEnum("generation_status").notNull().default("idle"),
    generationError: text("generation_error"),
    /**
     * Language of the code the topic teaches; null means no code challenges. `detected` values are
     * recomputed after ingestion, a `user` choice (including "none", stored as null) never is.
     */
    codeLanguage: text("code_language").$type<"javascript" | "typescript" | "python">(),
    codeLanguageSource: text("code_language_source").$type<"detected" | "user">(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "learning_topics_code_language_check",
      sql`${t.codeLanguage} is null or ${t.codeLanguage} in ('javascript', 'typescript', 'python')`,
    ),
    check(
      "learning_topics_code_language_source_check",
      sql`${t.codeLanguageSource} is null or ${t.codeLanguageSource} in ('detected', 'user')`,
    ),
  ],
);

// ─── Programs and courses ─────────────────────────────────────────────────────

/**
 * A program being drafted by Claude: intake in, research and draft out, then the owner's edits.
 * `draft` holds the validated draft and afterwards the owner's saved edits. Accepting it creates
 * the program (`accepted_program_id`).
 */
export const programDrafts = pgTable("program_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Normalized tag (lib/subjects.ts). */
  subject: text("subject").notNull(),
  depth: programDepthEnum("depth").notNull(),
  intake: jsonb("intake").$type<DraftIntake>().notNull().default({}),
  researchEnabled: boolean("research_enabled").notNull().default(true),
  status: draftStatusEnum("status").notNull().default("queued"),
  research: jsonb("research").$type<ProgramResearch>(),
  draft: jsonb("draft").$type<ProgramDraft>(),
  error: text("error"),
  /** One entry per course redraft that is running or failed (cleared when it succeeds). */
  redrafts: jsonb("redrafts").$type<DraftRedraft[]>().notNull().default([]),
  promptVersions: jsonb("prompt_versions").$type<Record<string, unknown>>().notNull().default({}),
  acceptedProgramId: uuid("accepted_program_id").references((): AnyPgColumn => programs.id, {
    onDelete: "set null",
  }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A subject taught as an ordered list of gated courses. Each course becomes an ordinary topic. */
export const programs = pgTable(
  "programs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    /** Normalized tag (lib/subjects.ts). */
    subject: text("subject").notNull(),
    depth: programDepthEnum("depth").notNull(),
    goal: text("goal"),
    /** Set together with `companion_url` for a program that follows an online course ("master-dev"). */
    companionSite: text("companion_site"),
    /** Canonical course URL. A program with this set is a companion program; unique when set. */
    companionUrl: text("companion_url"),
    /** The "done when" checks of a drafted program's goal. */
    goalChecks: jsonb("goal_checks").$type<string[]>(),
    draftedFrom: uuid("drafted_from").references((): AnyPgColumn => programDrafts.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("programs_companion_url_uq")
      .on(t.companionUrl)
      .where(sql`${t.companionUrl} is not null`),
  ],
);

/**
 * One course of a program, numbered from 1. `topic_id` is null until the course is started; it is
 * cleared if the topic is deleted. `completed_at` is written once (when the topic's last module is
 * mastered) and is sticky, like `path_modules.mastered_at`. Started courses always form a prefix
 * of the list: course N cannot start before N-1 is completed.
 */
export const programCourses = pgTable(
  "program_courses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programId: uuid("program_id")
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    goal: text("goal"),
    topicId: uuid("topic_id").references(() => learningTopics.id, { onDelete: "set null" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** Drafted courses only: what the learner can do after it (verb-first). */
    objectives: jsonb("objectives").$type<string[]>(),
    hours: integer("hours"),
    whyHere: text("why_here"),
    /** Library entries planned for this course (approved or proposed); the picker preselects the approved ones. */
    plannedSourceIds: uuid("planned_source_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** "core", or "capstone" for the closing course of a drafted program. */
    kind: text("kind").notNull().default("core"),
    createdAt: createdAt(),
  },
  (t) => [
    check("program_courses_kind_check", sql`${t.kind} in ('core', 'capstone')`),
    unique("program_courses_program_position_uq").on(t.programId, t.position),
    // A topic belongs to at most one course.
    uniqueIndex("program_courses_topic_id_uq")
      .on(t.topicId)
      .where(sql`${t.topicId} is not null`),
    index("program_courses_program_id_idx").on(t.programId),
  ],
);

/**
 * The Frontend Mentor style project of one course (every course of an ordinary program has at
 * most one). `met_at` is written once, by the first Met review, and is sticky.
 */
export const courseProjects = pgTable(
  "course_projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => programCourses.id, { onDelete: "cascade" }),
    programId: uuid("program_id")
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    /** "course" or "capstone". */
    kind: text("kind").notNull(),
    status: projectStatusEnum("status").notNull().default("generating"),
    brief: jsonb("brief").$type<ProjectBrief>(),
    /**
     * The concepts the brief may tag its stories with: short keys (`c1`, `c2`...) to concept ids,
     * written with the brief and replaced when it is regenerated. Null before a brief exists and
     * for a course with no topic.
     */
    conceptKeys: jsonb("concept_keys").$type<Record<string, string>>(),
    difficulty: projectDifficultyEnum("difficulty"),
    metAt: timestamp("met_at", { withTimezone: true }),
    error: text("error"),
    attempts: jsonb("attempts").$type<Record<string, unknown>[]>().notNull().default([]),
    promptVersion: text("prompt_version"),
    model: text("model"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("course_projects_kind_check", sql`${t.kind} in ('course', 'capstone')`),
    uniqueIndex("course_projects_course_id_uq").on(t.courseId),
    index("course_projects_program_id_idx").on(t.programId),
  ],
);

/**
 * One hand-in of a repo for review. `bundle` is the record of the files that were sent to the
 * model (secrets already dropped and redacted); the views never expose its text. Only one
 * submission per project can be in flight.
 */
export const projectSubmissions = pgTable(
  "project_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => courseProjects.id, { onDelete: "cascade" }),
    repoOwner: text("repo_owner").notNull(),
    repoName: text("repo_name").notNull(),
    /** Null means the repo's default branch. */
    ref: text("ref"),
    commitSha: text("commit_sha"),
    isPrivate: boolean("is_private"),
    liveUrl: text("live_url"),
    note: text("note"),
    status: submissionStatusEnum("status").notNull().default("queued"),
    manifest: jsonb("manifest").$type<RepoManifest>(),
    bundle: jsonb("bundle").$type<BundleFile[]>(),
    review: jsonb("review").$type<ProjectReview>(),
    /** "met" or "not_yet", computed in code; null until the review is ready. */
    verdict: text("verdict"),
    requiredMet: integer("required_met"),
    requiredTotal: integer("required_total"),
    error: text("error"),
    attempts: jsonb("attempts").$type<Record<string, unknown>[]>().notNull().default([]),
    promptVersion: text("prompt_version"),
    model: text("model"),
    /** When the owner opened the ready review on the project page. */
    viewedAt: timestamp("viewed_at", { withTimezone: true }),
    /** When this review's evidence was applied to concept mastery; set once, never cleared. */
    evidenceAppliedAt: timestamp("evidence_applied_at", { withTimezone: true }),
    /** How many concepts the evidence updated (0 when it was skipped). */
    evidenceConcepts: integer("evidence_concepts"),
    /** Why no evidence was applied: "same_commit" or null. */
    evidenceSkipped: text("evidence_skipped"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "project_submissions_verdict_check",
      sql`${t.verdict} is null or ${t.verdict} in ('met', 'not_yet')`,
    ),
    // One submission per project in flight.
    uniqueIndex("project_submissions_in_flight_uq")
      .on(t.projectId)
      .where(sql`${t.status} in ('queued', 'fetching', 'reviewing')`),
    index("project_submissions_project_id_idx").on(t.projectId),
  ],
);

/**
 * One "check the plan" run after a completed course: Claude's proposed changes to the courses not
 * yet started. One per completed course unless it failed.
 */
export const programReplans = pgTable(
  "program_replans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programId: uuid("program_id")
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    afterCourseId: uuid("after_course_id")
      .notNull()
      .references(() => programCourses.id, { onDelete: "cascade" }),
    status: replanStatusEnum("status").notNull().default("queued"),
    proposal: jsonb("proposal").$type<ProgramReplan>(),
    error: text("error"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("program_replans_after_course_uq")
      .on(t.afterCourseId)
      .where(sql`${t.status} <> 'failed'`),
    index("program_replans_program_id_idx").on(t.programId),
  ],
);

/**
 * One lesson of a companion program's course (section), from the course's public outline. The
 * transcript columns are reserved for the later one-click import and unused for now.
 */
export const programLessons = pgTable(
  "program_lessons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => programCourses.id, { onDelete: "cascade" }),
    /** Numbered from 1 within the course. */
    position: integer("position").notNull(),
    title: text("title").notNull(),
    url: text("url").notNull(),
    description: text("description"),
    /** Seconds from the start of the whole online course. */
    startSeconds: integer("start_seconds"),
    endSeconds: integer("end_seconds"),
    /** Cleared when the owner un-marks it; unlike `path_modules.mastered_at` it is not sticky. */
    watchedAt: timestamp("watched_at", { withTimezone: true }),
    transcriptStatus: lessonTranscriptStatusEnum("transcript_status").notNull().default("pending"),
    transcript: jsonb("transcript"),
    capturedAt: timestamp("captured_at", { withTimezone: true }),
    sourceId: uuid("source_id").references(() => sources.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("program_lessons_course_position_uq").on(t.courseId, t.position),
    unique("program_lessons_course_url_uq").on(t.courseId, t.url),
    index("program_lessons_course_id_idx").on(t.courseId),
  ],
);

// ─── Source library ───────────────────────────────────────────────────────────

/**
 * Sources the owner trusts. A row is a reference: topics copy a library source by adding it as a
 * normal `sources` row (linked through `sources.library_source_id`) and ingest it as usual.
 * `url` is the canonical form (lib/library-url.ts), unique across every status, so a rejected
 * entry blocks a later import from proposing it again.
 */
export const librarySources = pgTable(
  "library_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    kind: libraryKindEnum("kind").notNull(),
    domain: text("domain").notNull(),
    /** Normalized tags (lib/subjects.ts), at most 8. */
    subjects: text("subjects")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    note: text("note"),
    status: libraryStatusEnum("status").notNull(),
    origin: libraryOriginEnum("origin").notNull(),
    createdAt: createdAt(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("library_sources_url_uq").on(t.url),
    index("library_sources_subjects_gin").using("gin", t.subjects),
    index("library_sources_status_idx").on(t.status),
  ],
);

export const sources = pgTable(
  "sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    topicId: uuid("topic_id")
      .notNull()
      .references(() => learningTopics.id, { onDelete: "cascade" }),
    type: sourceTypeEnum("type").notNull(),
    origin: sourceOriginEnum("origin").notNull(),
    url: text("url"),
    title: text("title"),
    status: sourceStatusEnum("status").notNull().default("pending"),
    error: text("error"),
    /** Normalized markdown of the extracted text. */
    content: text("content"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    ingestedAt: timestamp("ingested_at", { withTimezone: true }),
    /** The library entry this source was added from; cleared if that entry is ever deleted. */
    librarySourceId: uuid("library_source_id").references(() => librarySources.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    index("sources_topic_id_idx").on(t.topicId),
    index("sources_library_source_id_idx").on(t.librarySourceId),
  ],
);

export const sourceChunks = pgTable(
  "source_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    anchorKind: anchorKindEnum("anchor_kind").notNull(),
    anchorLabel: text("anchor_label").notNull(),
    anchorValue: text("anchor_value").notNull(),
    text: text("text").notNull(),
    tokenCount: integer("token_count").notNull(),
  },
  (t) => [unique("source_chunks_source_position_uq").on(t.sourceId, t.position)],
);

// ─── Concepts ─────────────────────────────────────────────────────────────────

export const concepts = pgTable(
  "concepts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    topicId: uuid("topic_id")
      .notNull()
      .references(() => learningTopics.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    summary: text("summary").notNull(),
    difficulty: integer("difficulty").notNull(),
    beyondSource: boolean("beyond_source").notNull().default(false),
  },
  (t) => [unique("concepts_topic_slug_uq").on(t.topicId, t.slug)],
);

export const conceptSources = pgTable(
  "concept_sources",
  {
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    chunkId: uuid("chunk_id")
      .notNull()
      .references(() => sourceChunks.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.conceptId, t.chunkId] }),
    index("concept_sources_chunk_id_idx").on(t.chunkId),
  ],
);

export const conceptEdges = pgTable(
  "concept_edges",
  {
    fromConceptId: uuid("from_concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    toConceptId: uuid("to_concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    kind: edgeKindEnum("kind").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.fromConceptId, t.toConceptId, t.kind] }),
    index("concept_edges_to_idx").on(t.toConceptId),
  ],
);

export const misconceptions = pgTable(
  "misconceptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    statement: text("statement").notNull(),
    correction: text("correction").notNull(),
    chunkId: uuid("chunk_id").references(() => sourceChunks.id, { onDelete: "set null" }),
  },
  (t) => [index("misconceptions_concept_id_idx").on(t.conceptId)],
);

// ─── Learning paths ───────────────────────────────────────────────────────────

export const learningPaths = pgTable(
  "learning_paths",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    topicId: uuid("topic_id")
      .notNull()
      .references(() => learningTopics.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [unique("learning_paths_topic_version_uq").on(t.topicId, t.version)],
);

export const pathModules = pgTable(
  "path_modules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pathId: uuid("path_id")
      .notNull()
      .references(() => learningPaths.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    goal: text("goal").notNull(),
    /** Quizzes are generated lazily per module; this drives the "Start quiz" button state. */
    quizStatus: quizStatusEnum("quiz_status").notNull().default("none"),
    quizError: text("quiz_error"),
    /** Set when a module assessment is passed. A recorded event, so unlocks stay sticky. */
    masteredAt: timestamp("mastered_at", { withTimezone: true }),
  },
  (t) => [unique("path_modules_path_position_uq").on(t.pathId, t.position)],
);

export const moduleConcepts = pgTable(
  "module_concepts",
  {
    moduleId: uuid("module_id")
      .notNull()
      .references(() => pathModules.id, { onDelete: "cascade" }),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.moduleId, t.conceptId] }),
    index("module_concepts_concept_id_idx").on(t.conceptId),
  ],
);

// ─── Assessments, practice sets, study guides ─────────────────────────────────

export const assessments = pgTable(
  "assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    moduleId: uuid("module_id")
      .notNull()
      .references(() => pathModules.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    status: assessmentStatusEnum("status").notNull().default("generating"),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    /** Earliest time a retake may start after a Not Yet. */
    retakeAvailableAt: timestamp("retake_available_at", { withTimezone: true }),
    /** The decideAssessmentOutcome result. */
    summary: jsonb("summary").$type<Record<string, unknown>>(),
    /** Deterministic Not Yet prescription (weak concepts, re-reads, explain prompts). */
    prescription: jsonb("prescription").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("assessments_module_attempt_uq").on(t.moduleId, t.attemptNumber),
    // At most one assessment per module can be generating or in progress.
    uniqueIndex("assessments_one_active_per_module_idx")
      .on(t.moduleId)
      .where(sql`${t.status} in ('generating', 'in_progress')`),
  ],
);

export const practiceSets = pgTable(
  "practice_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    moduleId: uuid("module_id")
      .notNull()
      .references(() => pathModules.id, { onDelete: "cascade" }),
    reason: practiceSetReasonEnum("reason").notNull(),
    /** Concepts the set targets. */
    conceptIds: uuid("concept_ids").array().notNull(),
    /** Set for prescription sets: the Not Yet assessment that produced them. */
    assessmentId: uuid("assessment_id").references(() => assessments.id, { onDelete: "cascade" }),
    status: artifactStatusEnum("status").notNull().default("generating"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("practice_sets_module_id_idx").on(t.moduleId)],
);

export const studyGuides = pgTable("study_guides", {
  moduleId: uuid("module_id")
    .primaryKey()
    .references(() => pathModules.id, { onDelete: "cascade" }),
  status: artifactStatusEnum("status").notNull().default("generating"),
  error: text("error"),
  /** Validated study-guide object with anchors translated to chunk uuids. */
  guide: jsonb("guide").$type<Record<string, unknown>>(),
  promptVersion: text("prompt_version"),
  createdAt: createdAt(),
});

/** Generation state of a module's lessons, one row per module (like `study_guides`). */
export const moduleLessons = pgTable("module_lessons", {
  moduleId: uuid("module_id")
    .primaryKey()
    .references(() => pathModules.id, { onDelete: "cascade" }),
  status: artifactStatusEnum("status").notNull().default("generating"),
  error: text("error"),
  promptVersion: text("prompt_version"),
  createdAt: createdAt(),
});

/**
 * One row per lesson, in reading order. `payload` holds the validated lesson with anchors
 * translated to chunk uuids: concept_slugs, objectives, sections (heading, body_markdown, anchors,
 * beyond_source), clear_on and estimated_minutes.
 */
export const lessons = pgTable(
  "lessons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    moduleId: uuid("module_id")
      .notNull()
      .references(() => pathModules.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("lessons_module_position_uq").on(t.moduleId, t.position)],
);

/** A lesson the learner marked read. Written once; there is no "unread". */
export const lessonReads = pgTable("lesson_reads", {
  lessonId: uuid("lesson_id")
    .primaryKey()
    .references(() => lessons.id, { onDelete: "cascade" }),
  readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Activities, attempts, mastery ────────────────────────────────────────────

export const activities = pgTable(
  "activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    moduleId: uuid("module_id")
      .notNull()
      .references(() => pathModules.id, { onDelete: "cascade" }),
    mode: activityModeEnum("mode").notNull().default("quiz"),
    /** Full quiz item including answer and rubric. Never send to the learner before an attempt. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    difficulty: integer("difficulty").notNull(),
    position: integer("position").notNull(),
    /** Null for the module's initial practice quiz; set for targeted and prescription sets. */
    practiceSetId: uuid("practice_set_id").references(() => practiceSets.id, {
      onDelete: "cascade",
    }),
    /** Set only for assessment items. */
    assessmentId: uuid("assessment_id").references(() => assessments.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    // Positions are unique within a container: the initial practice quiz (both ids null), one
    // practice set, or one assessment. A plain (module_id, position) key would collide as soon
    // as a module has more than one container.
    uniqueIndex("activities_container_position_uq").on(
      t.moduleId,
      sql`coalesce(${t.practiceSetId}, ${t.assessmentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.position,
    ),
    // Compared as text: a new enum value cannot be used in the migration that adds it.
    check(
      "activities_assessment_mode_iff_assessment_id",
      sql`(${t.mode}::text = 'assessment') = (${t.assessmentId} is not null)`,
    ),
    index("activities_practice_set_id_idx").on(t.practiceSetId),
    index("activities_assessment_id_idx").on(t.assessmentId),
  ],
);

export const activityConcepts = pgTable(
  "activity_concepts",
  {
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.activityId, t.conceptId] }),
    index("activity_concepts_concept_id_idx").on(t.conceptId),
  ],
);

export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    response: jsonb("response").$type<Record<string, unknown>>().notNull(),
    score: real("score").notNull(),
    feedback: jsonb("feedback").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("attempts_activity_id_idx").on(t.activityId)],
);

export const conceptMastery = pgTable(
  "concept_mastery",
  {
    conceptId: uuid("concept_id")
      .primaryKey()
      .references(() => concepts.id, { onDelete: "cascade" }),
    score: real("score").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    // FSRS schedule (review/schedule.ts). Null until the concept's module is mastered (enrolled_at).
    stability: real("stability"),
    difficulty: real("difficulty"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    lastReviewedAt: timestamp("last_reviewed_at", { withTimezone: true }),
    reps: integer("reps").notNull().default(0),
    /** FSRS card state: 0 new, 1 learning, 2 review, 3 relearning. Null when not enrolled. */
    fsrsState: smallint("fsrs_state"),
    lapses: integer("lapses").notNull().default(0),
    /** Set when the concept joined the review schedule (its module was mastered). */
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }),
    /** Consecutive review answers below the passing score. */
    reviewMisses: integer("review_misses").notNull().default(0),
    /** Set once review misses reach the lapse limit; cleared by an attempt at the mastery threshold. */
    needsWorkSince: timestamp("needs_work_since", { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "concept_mastery_fsrs_state_check",
      sql`${t.fsrsState} is null or ${t.fsrsState} between 0 and 3`,
    ),
    // The review queue reads enrolled concepts by due date.
    index("concept_mastery_due_idx")
      .on(t.dueAt)
      .where(sql`${t.enrolledAt} is not null`),
  ],
);

// ─── Spaced review ────────────────────────────────────────────────────────────

export const reviewSessions = pgTable(
  "review_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null for the global queue; set when the session was started from a topic page. */
    topicId: uuid("topic_id").references(() => learningTopics.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    /** Null while the session is open. */
    completedAt: timestamp("completed_at", { withTimezone: true }),
    plannedCount: integer("planned_count").notNull(),
  },
  (t) => [index("review_sessions_open_idx").on(t.completedAt)],
);

export const reviewItems = pgTable(
  "review_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => reviewSessions.id, { onDelete: "cascade" }),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** The answer to this item; null until answered. */
    attemptId: uuid("attempt_id").references(() => attempts.id, { onDelete: "set null" }),
  },
  (t) => [
    unique("review_items_session_position_unique").on(t.sessionId, t.position),
    index("review_items_concept_idx").on(t.conceptId),
  ],
);

// ─── Generation log ───────────────────────────────────────────────────────────

export const generations = pgTable(
  "generations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    topicId: uuid("topic_id")
      .notNull()
      .references(() => learningTopics.id, { onDelete: "cascade" }),
    moduleId: uuid("module_id").references(() => pathModules.id, { onDelete: "set null" }),
    stage: text("stage").notNull(),
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    estCostUsd: numeric("est_cost_usd", { precision: 12, scale: 6 }),
    cliSessionId: text("cli_session_id"),
    latencyMs: integer("latency_ms").notNull().default(0),
    attempts: integer("attempts").notNull().default(1),
    validationOk: boolean("validation_ok").notNull(),
    validationErrors: jsonb("validation_errors")
      .$type<unknown[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("generations_topic_id_idx").on(t.topicId)],
);
