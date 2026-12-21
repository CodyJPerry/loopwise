// Mastery-gate generation stages: study guide, assessment and targeted practice. Each reuses the
// module context (same cached system prompt and envelope as the practice quiz), runs the
// validate-and-retry loop and persists in one transaction. Status bookkeeping and queue retries
// live in services/generation.ts.
import {
  checkAssessmentCoverage,
  checkCodeChallenges,
  checkLessons,
  checkPredictOutputs,
  checkQuiz,
  checkStudyGuide,
} from "contracts";
import { eq } from "drizzle-orm";
import { assessments, moduleLessons, practiceSets, studyGuides } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { generateValidated } from "@/server/llm/generate";
import { loadPrompt, renderPrompt } from "@/server/llm/prompts";
import {
  assessmentItemCount,
  assessmentShapeText,
  checkAssessmentCount,
  checkNotSeen,
  checkTargetedCodeItem,
  checkTargetedPractice,
  TARGETED_ITEMS_PER_CONCEPT,
} from "./module-checks";
import {
  describeModuleConcepts,
  formatSeenPrompts,
  loadLessonOutline,
  loadModuleGenContext,
  loadSeenPrompts,
} from "./module-context";
import {
  assessmentCountRule,
  checkChallengeCount,
  codeChallengeSection,
  targetedChallenges,
  targetedCountRule,
} from "./code-prompts";
import { LANGUAGE_NAMES } from "./code-prompts";
import {
  persistAssessment,
  persistLessons,
  persistPracticeSet,
  persistStudyGuide,
} from "./persist";
import {
  assessmentPredictRule,
  assessmentPredicts,
  checkPredictCount,
  predictOutputSection,
  targetedPredictRule,
  targetedPredicts,
} from "./predict-prompts";
import { dbRecorder, modelOf, sandboxVerifier, versionOf, type StageDeps } from "./stages";

export type ModuleStageDeps = StageDeps & { clock?: () => Date };

/**
 * Returned instead of running when a late or duplicate job finds its row no longer generating
 * (already ready, failed, or replaced). No model call is made and nothing is written.
 */
export type SkippedStage = { skipped: true; status: string };

const skipped = (status: string): SkippedStage => ({ skipped: true, status });

// ─── Study guide ─────────────────────────────────────────────────────────────

export async function runStudyGuide(
  moduleId: string,
  deps: ModuleStageDeps,
): Promise<{ topicId: string; conceptCount: number; keyTermCount: number } | SkippedStage> {
  // ensureStudyGuide creates the row as generating before queueing. A duplicate job that finds
  // it ready or failed does nothing (a missing row still runs, and the persist creates it).
  const [current] = await deps.db
    .select({ status: studyGuides.status })
    .from(studyGuides)
    .where(eq(studyGuides.moduleId, moduleId));
  if (current && current.status !== "generating") return skipped(current.status);

  const mc = await loadModuleGenContext(deps.db, moduleId);
  const { topic } = mc;
  const stage = await loadPrompt("study-guide");
  const promptVersion = versionOf(mc.system.version, stage.version);

  const { data } = await generateValidated(
    {
      stage: "study-guide",
      schemaId: "study-guide",
      system: mc.system.text,
      prompt: renderPrompt(stage.text, {
        topic: topic.title,
        depth: topic.depth,
        position: mc.mod.position,
        title: mc.mod.title,
        goal: mc.mod.goal,
        concepts: describeModuleConcepts(mc),
        assessment_shape: assessmentShapeText(topic.depth, mc.concepts.length),
      }),
      outlineNote: mc.outlineNote,
      promptVersion,
      model: modelOf(deps),
      check: (guide) => checkStudyGuide(guide, mc.slugs, mc.allowedChunkIds),
    },
    { client: deps.client, record: dbRecorder(deps.db, mc.mod.topicId, moduleId) },
  );

  await persistStudyGuide(deps.db, moduleId, data, mc.catalog, promptVersion);
  return {
    topicId: mc.mod.topicId,
    conceptCount: data.concepts.length,
    keyTermCount: data.key_terms.length,
  };
}

// ─── Lessons ─────────────────────────────────────────────────────────────────

/** The `{{code_note}}` line of the lessons prompt. */
export function lessonCodeNote(language: keyof typeof LANGUAGE_NAMES | null): string {
  return language
    ? `This topic's code language is ${LANGUAGE_NAMES[language]}. Write code examples in ${LANGUAGE_NAMES[language]} and tag their fenced blocks \`${language}\`.`
    : "This topic has no code language. Use code only where the sources do, and tag every fenced block with its language.";
}

/**
 * The module's lessons: one call through the shared envelope (same system prompt and schema as
 * every other stage, so the cached prefix hits), validated with the one retry, anchors translated
 * to chunk uuids, persisted with `module_lessons` set to ready.
 */
export async function runLessons(
  moduleId: string,
  deps: ModuleStageDeps,
): Promise<{ topicId: string; lessonCount: number; sectionCount: number } | SkippedStage> {
  // ensureLessons creates the row as generating before queueing. A duplicate job that finds it
  // ready or failed does nothing (a missing row still runs, and the persist creates it).
  const [current] = await deps.db
    .select({ status: moduleLessons.status })
    .from(moduleLessons)
    .where(eq(moduleLessons.moduleId, moduleId));
  if (current && current.status !== "generating") return skipped(current.status);

  const mc = await loadModuleGenContext(deps.db, moduleId);
  const { topic } = mc;
  const stage = await loadPrompt("lessons");
  const promptVersion = versionOf(mc.system.version, stage.version);

  const { data } = await generateValidated(
    {
      stage: "lessons",
      schemaId: "lessons",
      system: mc.system.text,
      prompt: renderPrompt(stage.text, {
        topic: topic.title,
        depth: topic.depth,
        position: mc.mod.position,
        title: mc.mod.title,
        goal: mc.mod.goal,
        code_note: lessonCodeNote(mc.codeLanguage),
        concepts: describeModuleConcepts(mc),
      }),
      outlineNote: mc.outlineNote,
      promptVersion,
      model: modelOf(deps),
      check: (lessons) => checkLessons(lessons, mc.slugs, mc.allowedChunkIds),
    },
    { client: deps.client, record: dbRecorder(deps.db, mc.mod.topicId, moduleId) },
  );

  const written = await persistLessons(deps.db, moduleId, data, mc.catalog, promptVersion);
  if (!written) return skipped("no longer generating");
  return {
    topicId: mc.mod.topicId,
    lessonCount: data.lessons.length,
    sectionCount: data.lessons.reduce((n, l) => n + l.sections.length, 0),
  };
}

// ─── Assessment ──────────────────────────────────────────────────────────────

export async function runAssessment(
  assessmentId: string,
  deps: ModuleStageDeps,
): Promise<{ topicId: string; moduleId: string; itemCount: number }> {
  const [row] = await deps.db
    .select({
      moduleId: assessments.moduleId,
      attemptNumber: assessments.attemptNumber,
      status: assessments.status,
    })
    .from(assessments)
    .where(eq(assessments.id, assessmentId));
  if (!row) throw new ServiceError("That assessment does not exist.", "not_found");
  if (row.status !== "generating") {
    // Already generated (or abandoned): never spend a call replacing live questions.
    throw new ServiceError(
      `This assessment is ${row.status.replace("_", " ")} already.`,
      "conflict",
    );
  }

  const mc = await loadModuleGenContext(deps.db, row.moduleId);
  const { topic, codeLanguage } = mc;
  const targetItems = assessmentItemCount(topic.depth, mc.concepts.length);
  const [stage, seen, code, predict] = await Promise.all([
    loadPrompt("assessment"),
    loadSeenPrompts(deps.db, row.moduleId, { excludeAssessmentId: assessmentId }),
    codeChallengeSection(codeLanguage, assessmentCountRule(targetItems)),
    predictOutputSection(codeLanguage, assessmentPredictRule(targetItems)),
  ]);

  const { data } = await generateValidated(
    {
      stage: "assessment",
      schemaId: "quiz",
      system: mc.system.text,
      prompt: renderPrompt(stage.text, {
        topic: topic.title,
        depth: topic.depth,
        position: mc.mod.position,
        title: mc.mod.title,
        goal: mc.mod.goal,
        attempt_number: row.attemptNumber,
        concepts: describeModuleConcepts(mc),
        item_count: targetItems,
        seen: formatSeenPrompts(seen),
        code_challenges: code.text,
        predict_output: predict.text,
      }),
      outlineNote: mc.outlineNote,
      promptVersion: versionOf(mc.system.version, stage.version, code.version, predict.version),
      model: modelOf(deps),
      normalize: (quiz) => ({
        ...quiz,
        module: mc.mod.position,
        // Assessment questions must be answerable from the source.
        items: quiz.items.map((item) => ({ ...item, beyond_source: false })),
      }),
      check: (quiz) => [
        ...checkQuiz(quiz, mc.slugs, mc.allowedChunkIds),
        // Also enforces the code-topic mix: at least 1 code_challenge, at most 40%, and
        // multiple_choice plus predict_output at most 30%.
        ...checkAssessmentCoverage(quiz, mc.slugs, { topicLanguage: codeLanguage }),
        ...checkCodeChallenges(quiz, { topicLanguage: codeLanguage }),
        ...checkPredictOutputs(quiz, { topicLanguage: codeLanguage }),
        ...checkPredictCount(quiz, codeLanguage, assessmentPredicts(targetItems)),
        ...checkAssessmentCount(quiz, topic.depth, mc.concepts.length),
        ...checkNotSeen(quiz.items, seen),
      ],
      verify: sandboxVerifier(deps, codeLanguage),
    },
    { client: deps.client, record: dbRecorder(deps.db, mc.mod.topicId, row.moduleId) },
  );

  const now = (deps.clock ?? (() => new Date()))();
  const { itemCount } = await persistAssessment(
    deps.db,
    assessmentId,
    row.moduleId,
    data,
    mc.catalog,
    mc.lookup,
    now,
  );
  return { topicId: mc.mod.topicId, moduleId: row.moduleId, itemCount };
}

// ─── Targeted practice ───────────────────────────────────────────────────────

const REASON_TEXT = {
  targeted:
    "The learner asked for more practice because these concepts do not meet the mastery rule yet.",
  prescription:
    "The learner just received Not Yet on this module's assessment, and these were the weak concepts. This set is the remediation to complete before a retake, so aim squarely at the gaps a weak answer would show.",
  refresher:
    "The learner passed this module earlier, but spaced review shows these concepts have faded (repeated misses in review). This set is a refresher: bring the ideas back, starting from the basics of each concept.",
  review:
    "The learner is in spaced review, and every question already written for these concepts was answered recently. This set supplies new review questions that test the same ideas in fresh ways.",
} as const;

export async function runPracticeSet(
  practiceSetId: string,
  deps: ModuleStageDeps,
): Promise<{ topicId: string; moduleId: string; itemCount: number } | SkippedStage> {
  const [set] = await deps.db
    .select({
      moduleId: practiceSets.moduleId,
      reason: practiceSets.reason,
      conceptIds: practiceSets.conceptIds,
      status: practiceSets.status,
    })
    .from(practiceSets)
    .where(eq(practiceSets.id, practiceSetId));
  if (!set) throw new ServiceError("That practice set does not exist.", "not_found");
  if (set.status !== "generating") return skipped(set.status);

  const mc = await loadModuleGenContext(deps.db, set.moduleId);
  const { topic, codeLanguage } = mc;
  const wanted = new Set(set.conceptIds);
  const targets = mc.concepts.filter((c) => wanted.has(c.id));
  if (targets.length === 0) {
    throw new ServiceError("This practice set has no concepts from its module to practise.");
  }
  const targetSlugs = targets.map((c) => c.slug);
  const [stage, seen, code, predict, lessonOutline] = await Promise.all([
    loadPrompt("practice-targeted"),
    loadSeenPrompts(deps.db, set.moduleId),
    codeChallengeSection(codeLanguage, targetedCountRule(targets.length)),
    predictOutputSection(codeLanguage, targetedPredictRule(targets.length)),
    loadLessonOutline(deps.db, set.moduleId),
  ]);

  const { data } = await generateValidated(
    {
      stage: "practice-set",
      schemaId: "quiz",
      system: mc.system.text,
      prompt: renderPrompt(stage.text, {
        topic: topic.title,
        depth: topic.depth,
        position: mc.mod.position,
        title: mc.mod.title,
        goal: mc.mod.goal,
        reason: REASON_TEXT[set.reason],
        concepts: describeModuleConcepts(mc, new Set(targetSlugs)),
        per_concept: TARGETED_ITEMS_PER_CONCEPT,
        item_total: TARGETED_ITEMS_PER_CONCEPT * targets.length,
        concept_count: targets.length,
        seen: formatSeenPrompts(seen),
        code_challenges: code.text,
        predict_output: predict.text,
        lessons: lessonOutline,
      }),
      outlineNote: mc.outlineNote,
      promptVersion: versionOf(mc.system.version, stage.version, code.version, predict.version),
      model: modelOf(deps),
      normalize: (quiz) => ({ ...quiz, module: mc.mod.position }),
      check: (quiz) => [
        // checkQuiz with only the target slugs rejects items about any other concept.
        ...checkQuiz(quiz, targetSlugs, mc.allowedChunkIds),
        ...checkTargetedPractice(quiz, targetSlugs),
        ...checkTargetedCodeItem(quiz, codeLanguage),
        ...checkCodeChallenges(quiz, { topicLanguage: codeLanguage }),
        ...checkChallengeCount(quiz, codeLanguage, targetedChallenges(targets.length)),
        ...checkPredictOutputs(quiz, { topicLanguage: codeLanguage }),
        ...checkPredictCount(quiz, codeLanguage, targetedPredicts(targets.length)),
        ...checkNotSeen(quiz.items, seen),
      ],
      verify: sandboxVerifier(deps, codeLanguage),
    },
    { client: deps.client, record: dbRecorder(deps.db, mc.mod.topicId, set.moduleId) },
  );

  const { itemCount } = await persistPracticeSet(
    deps.db,
    practiceSetId,
    set.moduleId,
    data,
    mc.catalog,
    mc.lookup,
  );
  return { topicId: mc.mod.topicId, moduleId: set.moduleId, itemCount };
}
