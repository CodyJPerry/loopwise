// Mastery-gate generation stages: study guide, assessment and targeted practice. Each reuses the
// module context (same cached system prompt and envelope as the practice quiz), runs the
// validate-and-retry loop and persists in one transaction. Status bookkeeping and queue retries
// live in services/generation.ts.
import {
  checkAssessmentCoverage,
  checkCodeChallenges,
  checkQuiz,
  checkStudyGuide,
} from "contracts";
import { eq } from "drizzle-orm";
import { assessments, practiceSets, studyGuides } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { generateValidated } from "@/server/llm/generate";
import { loadPrompt, renderPrompt } from "@/server/llm/prompts";
import {
  assessmentItemCount,
  assessmentShapeText,
  checkAssessmentCount,
  checkNotSeen,
  checkTargetedPractice,
  TARGETED_ITEMS_PER_CONCEPT,
} from "./module-checks";
import {
  describeModuleConcepts,
  formatSeenPrompts,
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
import { persistAssessment, persistPracticeSet, persistStudyGuide } from "./persist";
import { dbRecorder, modelOf, versionOf, type StageDeps } from "./stages";
import { getVerificationPool, verifyCodeChallenges } from "./verify-code";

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
  const [stage, seen, code] = await Promise.all([
    loadPrompt("assessment"),
    loadSeenPrompts(deps.db, row.moduleId, { excludeAssessmentId: assessmentId }),
    codeChallengeSection(codeLanguage, assessmentCountRule(targetItems)),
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
      }),
      promptVersion: versionOf(mc.system.version, stage.version, code.version),
      model: modelOf(deps),
      normalize: (quiz) => ({
        ...quiz,
        module: mc.mod.position,
        // Assessment questions must be answerable from the source.
        items: quiz.items.map((item) => ({ ...item, beyond_source: false })),
      }),
      check: (quiz) => [
        ...checkQuiz(quiz, mc.slugs, mc.allowedChunkIds),
        // Also enforces the code-topic mix: at least 1 code_challenge, at most 40%.
        ...checkAssessmentCoverage(quiz, mc.slugs, { topicLanguage: codeLanguage }),
        ...checkCodeChallenges(quiz, { topicLanguage: codeLanguage }),
        ...checkAssessmentCount(quiz, topic.depth, mc.concepts.length),
        ...checkNotSeen(quiz.items, seen),
      ],
      verify: (quiz) =>
        verifyCodeChallenges(quiz, deps.runner ?? getVerificationPool(), {
          topicLanguage: codeLanguage,
        }),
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
  const [stage, seen, code] = await Promise.all([
    loadPrompt("practice-targeted"),
    loadSeenPrompts(deps.db, set.moduleId),
    codeChallengeSection(codeLanguage, targetedCountRule(targets.length)),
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
      }),
      promptVersion: versionOf(mc.system.version, stage.version, code.version),
      model: modelOf(deps),
      normalize: (quiz) => ({ ...quiz, module: mc.mod.position }),
      check: (quiz) => [
        // checkQuiz with only the target slugs rejects items about any other concept.
        ...checkQuiz(quiz, targetSlugs, mc.allowedChunkIds),
        ...checkTargetedPractice(quiz, targetSlugs),
        ...checkCodeChallenges(quiz, { topicLanguage: codeLanguage }),
        ...checkChallengeCount(quiz, codeLanguage, targetedChallenges(targets.length)),
        ...checkNotSeen(quiz.items, seen),
      ],
      verify: (quiz) =>
        verifyCodeChallenges(quiz, deps.runner ?? getVerificationPool(), {
          topicLanguage: codeLanguage,
        }),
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
