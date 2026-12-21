// End-to-end smoke run against a real public page and the logged-in Claude CLI.
// Runs everything in-process (no dev server): a pg-boss worker with the real job handlers is
// started inside this script, and the services are called directly.
//
// Covers the whole learning loop including the mastery gates. A simulated clock (injected into
// the attempt and assessment services) spreads answers over several days: module gate, study
// guide, practice on two days, a deliberate Not Yet, cooldown, prescription, a retake with new
// questions, Pass, and the next module unlocking. Then the retention path: enrolment at Pass, a review session, predict_output, a lapse into needs work and a refresher. About 33 CLI calls, roughly 5 to 8 min.
// Lessons come first: module 1's lessons are generated, every tested path is refused until each
// lesson is marked read, and a multi_select answer is graded by rule with no model call.
// Includes the code challenge path: sandboxed runs of the starter and the reference solution.
//
//   pnpm smoke           run, then delete the smoke topic
//   pnpm smoke --keep    keep the topic so you can open it in the UI
//
// Exit codes: 0 passed, 1 failed, 2 skipped (Claude CLI missing or not logged in).
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { DEPTH_CONCEPT_RANGE, findPrerequisiteCycle, type QuizItem } from "contracts";
import { getConfig } from "@/config";
import { db, pool } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  assessments,
  attempts,
  conceptMastery,
  concepts,
  generations,
  moduleConcepts,
  practiceSets,
  sourceChunks,
  sources,
} from "@/server/db/schema";
import {
  assessmentActivities,
  initialPracticeActivities,
  practiceSetActivities,
} from "@/server/db/scopes";
import { ServiceError } from "@/server/errors";
import { getBoss } from "@/server/jobs/boss";
import { handlers } from "@/server/jobs/handlers";
import { QUEUES } from "@/server/jobs/queues";
import { ClaudeCliClient } from "@/server/llm/claude-cli";
import { LlmError } from "@/server/llm/errors";
import type { LlmClient } from "@/server/llm/types";
import { scorePredictOutput } from "@/server/progress/predict-score";
import {
  completeReviewSession,
  getModuleRefresher,
  getReviewQueue,
  getReviewSession,
  requestRefresherSet,
  startReviewSession,
  submitReviewAnswer,
  type ReviewDeps,
} from "@/server/services/review";
import { getLlmClient } from "@/server/llm/client";
import {
  generateModuleQuiz,
  getConceptMap,
  getLearningPath,
  startGeneration,
} from "@/server/services/generation";
import {
  answerAssessmentItem,
  getAssessment,
  getModuleProgress,
  startAssessment,
  submitAssessment,
  type AssessmentDeps,
} from "@/server/services/assessments";
import { enqueueGenerationJob } from "@/server/services/assessment-jobs";
import { submitAttempt } from "@/server/services/attempts";
import { shutdownCodePool } from "@/server/code/pool";
import { checkHidden, countWords, runExamples } from "@/server/services/code-challenges";
import { getTopicCodeLanguage } from "@/server/services/code-language";
import { ensureStudyGuide, getStudyGuide } from "@/server/services/study-guides";
import { ensureLessons, getLesson, getLessons, markLessonRead } from "@/server/services/lessons";
import { getModuleQuiz, toLearnerView } from "@/server/services/quizzes";
import { addUrlSource, listSources } from "@/server/services/sources";
import { createTopic, deleteTopic, getTopic } from "@/server/services/topics";

const SMOKE_URL = "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Closures";
const KEEP = process.argv.includes("--keep");
const FORBIDDEN_LEARNER_KEYS = new Set([
  "answer",
  "rubric",
  "correct",
  "misconception",
  "solution",
  "tests",
  "expected_output",
  "expectedOutput",
]);
const INGEST_TIMEOUT_MS = 120_000;
const POLL_MS = 2_000;

const failures: string[] = [];
const startedAt = Date.now();
const timings: Record<string, number> = {};

function expect(condition: unknown, message: string): void {
  console.log(`  [${condition ? "ok" : "FAIL"}] ${message}`);
  if (!condition) failures.push(message);
}

function step(name: string): void {
  console.log(`\n== ${name}`);
}

async function timed<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now();
  try {
    return await fn();
  } finally {
    timings[name] = Date.now() - t0;
  }
}

async function poll<T>(
  describe: string,
  timeoutMs: number,
  read: () => Promise<T>,
  done: (value: T) => boolean,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last = await read();
  let lastPrinted = "";
  while (!done(last)) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${describe}`);
    await new Promise((r) => setTimeout(r, POLL_MS));
    last = await read();
    const printed = JSON.stringify(last).slice(0, 80);
    if (printed !== lastPrinted) {
      lastPrinted = printed;
      console.log(`  ... ${describe}: ${printed}`);
    }
  }
  return last;
}

function findForbiddenKeys(value: unknown, trail = "$"): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => findForbiddenKeys(v, `${trail}[${i}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, v]) => [
      ...(FORBIDDEN_LEARNER_KEYS.has(key) ? [`${trail}.${key}`] : []),
      ...findForbiddenKeys(v, `${trail}.${key}`),
    ]);
  }
  return [];
}

/** One tiny Haiku call proves the CLI is installed and the subscription login works headless. */
async function claudeIsAvailable(): Promise<boolean> {
  const { claudeCliPath } = getConfig();
  try {
    await new ClaudeCliClient({ cliPath: claudeCliPath, timeoutMs: 120_000 }).generate({
      system: "You are a connectivity probe. Answer with the requested JSON only.",
      prompt: 'Return ok set to true and word set to "ready".',
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["ok", "word"],
        properties: { ok: { type: "boolean" }, word: { type: "string" } },
      },
      model: "haiku",
    });
    return true;
  } catch (error) {
    if (
      error instanceof LlmError &&
      (error.kind === "cli_missing" || error.kind === "not_logged_in")
    ) {
      return false;
    }
    throw error;
  }
}

async function registerWorkers() {
  const boss = await getBoss();
  const { generationConcurrency } = getConfig();
  const generationOptions = { localConcurrency: generationConcurrency, includeMetadata: true };
  await boss.work(QUEUES.ingestSource, handlers[QUEUES.ingestSource]);
  for (const queue of Object.values(QUEUES)) {
    if (queue === QUEUES.ingestSource) continue;
    // Every generation queue (concept map, path, quiz, study guide, assessment, practice set).
    await boss.work(queue, generationOptions, handlers[queue] as never);
  }
  return boss;
}

async function run(): Promise<{ topicId: string }> {
  const { claudeTimeoutMs } = getConfig();
  const generationWaitMs = claudeTimeoutMs * 3;

  step("Claude CLI");
  if (!(await claudeIsAvailable())) {
    console.log("skipped: Claude CLI not logged in");
    process.exit(2);
  }
  console.log("  [ok] subscription login works");

  await registerWorkers();

  step("Ingest");
  const topic = await createTopic({
    title: `Smoke test ${new Date().toISOString()}`,
    depth: "skim",
  });
  const topicId = topic.id;
  console.log(`  topic ${topicId}`);
  const added = await addUrlSource(topicId, SMOKE_URL);
  const source = await timed("ingest", () =>
    poll(
      "source status",
      INGEST_TIMEOUT_MS,
      async () => (await listSources(topicId)).find((s) => s.id === added.id)!,
      (s) => ["ready", "failed", "needs_transcript"].includes(s.status),
    ),
  );
  expect(
    source.status === "ready",
    `source ready (status ${source.status}${source.error ? `: ${source.error}` : ""})`,
  );
  const chunks = await db
    .select({ id: sourceChunks.id })
    .from(sourceChunks)
    .where(eq(sourceChunks.sourceId, added.id));
  expect(chunks.length > 0, `source has chunks (${chunks.length})`);
  if (source.status !== "ready" || chunks.length === 0) return { topicId };

  step("Concept map and learning path");
  await startGeneration(topicId);
  const finished = await timed("generate map + path", () =>
    poll(
      "generation status",
      generationWaitMs,
      async () => (await getTopic(topicId))!,
      (t) => t.generationStatus === "ready" || t.generationStatus === "failed",
    ),
  );
  expect(
    finished.generationStatus === "ready",
    `generation ready (${finished.generationStatus}${finished.generationError ? `: ${finished.generationError}` : ""})`,
  );
  if (finished.generationStatus !== "ready") return { topicId };

  const map = await getConceptMap(topicId);
  const { min: minConcepts, max: maxConcepts } = DEPTH_CONCEPT_RANGE.skim;
  expect(
    map.concepts.length >= minConcepts && map.concepts.length <= maxConcepts,
    `concept count ${map.concepts.length} within skim range ${minConcepts}-${maxConcepts}`,
  );
  expect(findPrerequisiteCycle(map.edges) === null, "prerequisite edges are acyclic");
  const slugs = new Set(map.concepts.map((c) => c.slug));
  expect(
    map.edges.every((e) => slugs.has(e.from) && slugs.has(e.to)),
    "every edge references an existing concept",
  );
  expect(
    map.concepts.every((c) => c.beyondSource || c.citations.length > 0),
    "every concept is cited or flagged beyond_source",
  );

  const path = await getLearningPath(topicId);
  const covered = path.modules.flatMap((m) => m.concepts.map((c) => c.slug));
  expect(path.modules.length > 0, `path has ${path.modules.length} modules`);
  expect(
    covered.length === slugs.size &&
      new Set(covered).size === covered.length &&
      covered.every((s) => slugs.has(s)),
    "path covers every concept exactly once",
  );

  const module1 = path.modules[0]!;
  const lessonCount = await runLessonsStep(topicId, module1, generationWaitMs);
  if (lessonCount === 0) return { topicId };

  step("Module 1 quiz");
  await generateModuleQuiz(module1.id);
  const quizState = await timed("generate quiz", () =>
    poll(
      "quiz status",
      generationWaitMs,
      async () => (await getLearningPath(topicId)).modules.find((m) => m.id === module1.id)!,
      (m) => m.quizStatus === "ready" || m.quizStatus === "failed",
    ),
  );
  expect(
    quizState.quizStatus === "ready",
    `quiz ready (${quizState.quizStatus}${quizState.quizError ? `: ${quizState.quizError}` : ""})`,
  );
  if (quizState.quizStatus !== "ready") return { topicId };

  const rows = await db
    .select({ id: activities.id, payload: activities.payload })
    .from(activities)
    .where(and(eq(activities.moduleId, module1.id), initialPracticeActivities()))
    .orderBy(asc(activities.position));
  expect(rows.length > 0, `quiz has ${rows.length} items`);
  const topicChunks = await db
    .select({ id: sourceChunks.id })
    .from(sourceChunks)
    .innerJoin(sources, eq(sources.id, sourceChunks.sourceId))
    .where(eq(sources.topicId, topicId));
  const chunkIds = new Set(topicChunks.map((c) => c.id));
  const anchorIds = rows.flatMap((r) =>
    ((r.payload.anchors ?? []) as { chunk_id: string }[]).map((a) => a.chunk_id),
  );
  const everyItemAnchored = rows.every((r) => ((r.payload.anchors ?? []) as unknown[]).length > 0);
  expect(
    everyItemAnchored && anchorIds.every((id) => chunkIds.has(id)),
    `all ${anchorIds.length} quiz anchors resolve to chunks of this topic`,
  );

  logKinds(
    "module 1 quiz",
    rows.map((r) => (r.payload as unknown as QuizItem).kind),
  );
  await checkReadingGate(module1, rows[0]!.id);

  step("Learner view and attempt");
  clockNow = dayOffset(0);
  const quiz = await getModuleQuiz(module1.id);
  const leaked = findForbiddenKeys(
    quiz.items.map(({ attempts: _attempts, ...learner }) => learner),
  );
  expect(
    leaked.length === 0,
    `learner view has no answer/rubric/correct/misconception/solution/tests keys${leaked.length ? ` (found ${leaked.join(", ")})` : ""}`,
  );

  const mc = quiz.items.find((i) => i.kind === "multiple_choice");
  const mcRow = mc ? rows.find((r) => r.id === mc.activityId) : undefined;
  expect(mc, "module 1 quiz contains a multiple-choice item");
  if (mc) {
    const correct = (mcRow!.payload as unknown as QuizItem).options!.findIndex((o) => o.correct);
    const result = await submitAttempt(mc.activityId, { optionIndex: correct }, attemptDeps());
    expect(result.gradedBy === "rule", `multiple choice graded by rule (score ${result.score})`);
    const attemptRows = await db
      .select({ id: attempts.id })
      .from(attempts)
      .where(eq(attempts.activityId, mc.activityId));
    expect(attemptRows.length === 1, "attempt row stored");
    const conceptIds = (
      await db
        .select({ id: activityConcepts.conceptId })
        .from(activityConcepts)
        .where(eq(activityConcepts.activityId, mc.activityId))
    ).map((r) => r.id);
    const mastery = await db
      .select({ id: conceptMastery.conceptId })
      .from(conceptMastery)
      .where(inArray(conceptMastery.conceptId, conceptIds));
    expect(
      conceptIds.length > 0 && mastery.length === conceptIds.length,
      `mastery rows exist for ${mastery.length}/${conceptIds.length} covered concepts`,
    );
  }

  await checkMultiSelect(
    "module 1 quiz",
    rows.map((r) => ({ id: r.id, item: r.payload as unknown as QuizItem })),
  );
  await runCodeChallengeChecks(topicId, rows, quiz.items);

  await runMasteryPath(topicId, path.modules, generationWaitMs);
  return { topicId };
}

// ─── Lessons and the reading gate ────────────────────────────────────────────

type ModuleRef = { id: string; concepts: { slug: string; name: string }[] };

/** Generates the module's lessons (one Claude call) and checks their shape and coverage. */
async function runLessonsStep(
  topicId: string,
  module1: ModuleRef,
  waitMs: number,
): Promise<number> {
  step("Module 1 lessons");
  await ensureLessons(module1.id);
  const state = await timed("generate lessons", () =>
    poll(
      "lessons status",
      waitMs,
      async () => getLessons(module1.id),
      (l) => l.status === "ready" || l.status === "failed",
    ),
  );
  expect(
    state.status === "ready",
    `lessons ready (${state.status}${state.error ? `: ${state.error}` : ""})`,
  );
  if (state.status !== "ready") return 0;
  console.log(
    `  lessons: ${state.lessons.map((l) => `${l.position}. ${l.title} (${l.minutes} min)`).join("; ")}`,
  );
  expect(
    state.lessons.length >= 2 && state.lessons.length <= 6,
    `module 1 has ${state.lessons.length} lessons (2 to 6)`,
  );
  const covered = new Set(state.lessons.flatMap((l) => l.conceptNames));
  expect(
    module1.concepts.every((c) => covered.has(c.name)),
    `lessons cover every module concept (${[...covered].join(", ")})`,
  );
  expect(
    state.lessons.every((l) => !l.read) && !state.gate.open,
    `every lesson starts unread and the gate is closed (${state.gate.reasons.join("; ")})`,
  );

  const topicChunks = await db
    .select({ id: sourceChunks.id })
    .from(sourceChunks)
    .innerJoin(sources, eq(sources.id, sourceChunks.sourceId))
    .where(eq(sources.topicId, topicId));
  const chunkIds = new Set(topicChunks.map((c) => c.id));
  for (const summary of state.lessons) {
    const lesson = await getLesson(module1.id, summary.position);
    const sourced = lesson.sections.filter((x) => !x.beyondSource);
    expect(
      lesson.sections.length >= 1 &&
        lesson.sections.every((x) => x.markdown.trim().length > 0) &&
        sourced.every(
          (x) => x.citations.length > 0 && x.citations.every((c) => chunkIds.has(c.chunkId)),
        ),
      `lesson ${lesson.position} has ${lesson.sections.length} section(s), ${lesson.sections.length - sourced.length} beyond the source, and every sourced section cites this topic`,
    );
    expect(
      lesson.objectives.length >= 2 && lesson.clearOn.length >= 2,
      `lesson ${lesson.position} has objectives and a "clear on" list`,
    );
  }
  return state.lessons.length;
}

/** Every tested path refuses until each lesson is read; then the gate opens. */
async function checkReadingGate(module1: ModuleRef, someActivityId: string): Promise<void> {
  step("Reading gate: refused until every lesson is read");
  const { requestPracticeSet } = await import("@/server/services/assessments");
  const before = await getLessons(module1.id);
  const expected = `Read ${before.lessons.length} more lessons first.`;
  clockNow = dayOffset(0);
  const refusals = await Promise.all([
    refused("quiz view", () => getModuleQuiz(module1.id)),
    refused("quiz answer", () => submitAttempt(someActivityId, { optionIndex: 0 }, attemptDeps())),
    refused("practice set request", () =>
      requestPracticeSet(module1.id, undefined, assessmentDeps()),
    ),
    refused("assessment start", () => startAssessment(module1.id, assessmentDeps())),
  ]);
  expect(
    refusals.every((m) => m === expected),
    `quiz, answer, practice and assessment all refuse with "${expected}" (${refusals.join(" | ")})`,
  );
  const guide = await refused("study guide is not gated", async () => {
    await ensureStudyGuide(module1.id);
    throw new ServiceError("allowed");
  });
  expect(guide === "allowed", "the study guide stays available while lessons are unread");

  let last = { next: null as number | null, allRead: false };
  for (const lesson of before.lessons) {
    last = await markLessonRead(lesson.id, { db, clock: () => clockNow });
    const again = await markLessonRead(lesson.id, { db, clock: () => clockNow });
    expect(
      again.allRead === last.allRead,
      `marking lesson ${lesson.position} read twice is harmless`,
    );
  }
  const after = await getLessons(module1.id);
  expect(
    last.allRead && after.gate.open && after.lessons.every((l) => l.read),
    "after the last lesson the gate is open and every lesson is read",
  );
}

// ─── multi_select and kind mixes ─────────────────────────────────────────────

let multiSelectChecked = false;

/** Logs how many of each question kind a quiz or practice set holds (no assertion). */
function logKinds(label: string, kinds: string[]): void {
  const counts = new Map<string, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const text = [...counts.entries()].map(([k, n]) => `${k} ${n}`).join(", ");
  console.log(`  kinds, ${label} (${kinds.length} items): ${text || "none"}`);
}

/**
 * Answers one multi_select item if the set has one: a wrong-only pick scores 0 and the correct
 * set scores 1, both by rule, with no grading call. Only the first one found is checked.
 */
async function checkMultiSelect(label: string, items: StoredItem[]): Promise<void> {
  const found = items.find((i) => i.item.kind === "multi_select");
  if (multiSelectChecked || !found) return;
  step(`multi_select (${label}): graded by rule, no model call`);
  const options = found.item.options ?? [];
  const wrong = options.map((o, index) => (o.correct ? -1 : index)).filter((i) => i >= 0);
  const calls = gradingCalls;
  clockNow = dayOffset(0, 2);
  const miss = await submitAttempt(found.id, { optionIndexes: [wrong[0]!] }, attemptDeps());
  expect(
    miss.gradedBy === "rule" && miss.score === 0,
    `a wrong-only pick scores 0 by rule (${miss.score})`,
  );
  const hit = await submitAttempt(found.id, modelAnswer(found.item), attemptDeps());
  expect(
    hit.gradedBy === "rule" && hit.score === 1,
    `the full correct set scores 1 by rule (${hit.score})`,
  );
  expect(gradingCalls === calls, "multi_select made no model call (grading counter unchanged)");
  multiSelectChecked = true;
}

// ─── Code challenges ─────────────────────────────────────────────────────────

/**
 * The practice quiz of a JavaScript topic carries verified code challenges. Runs the real sandbox:
 * the starter must fail, the reference solution must pass, and the submit path grades both.
 */
async function runCodeChallengeChecks(
  topicId: string,
  rows: { id: string; payload: Record<string, unknown> }[],
  learnerItems: { activityId: string; kind: string; code?: unknown }[],
): Promise<void> {
  step("Code challenges (practice)");
  const language = await getTopicCodeLanguage(topicId);
  expect(language === "javascript", `topic language detected as javascript (${language})`);

  const challenges = rows.filter(
    (r) => (r.payload as unknown as QuizItem).kind === "code_challenge",
  );
  expect(challenges.length > 0, `practice quiz has ${challenges.length} code challenge(s)`);
  const row = challenges[0];
  if (!row) return;
  const item = row.payload as unknown as QuizItem;
  const code = item.code!;

  const view = learnerItems.find((i) => i.activityId === row.id);
  expect(
    view?.kind === "code_challenge" && view.code !== undefined,
    "the learner view carries the challenge workspace data (and the forbidden-key check above found no solution or tests)",
  );

  clockNow = dayOffset(0);
  const solutionRun = await runExamples(row.id, code.solution);
  expect(
    solutionRun.examples.length > 0 && solutionRun.examples.every((e) => e.pass),
    `reference solution passes all ${solutionRun.examples.length} example(s)`,
  );
  const hiddenOnSolution = await checkHidden(row.id, code.solution);
  expect(
    hiddenOnSolution.total > 0 && hiddenOnSolution.passed === hiddenOnSolution.total,
    `reference solution passes all ${hiddenOnSolution.total} hidden test(s)`,
  );
  // Generation guarantees the starter fails at least one HIDDEN test; assert exactly that.
  const hiddenOnStarter = await checkHidden(row.id, code.starter);
  expect(
    hiddenOnStarter.passed < hiddenOnStarter.total,
    `the starter fails at least one hidden test (${hiddenOnStarter.passed}/${hiddenOnStarter.total} pass)`,
  );
  const starterRun = await runExamples(row.id, code.starter);
  console.log(
    `  starter on the examples: ${starterRun.examples.filter((e) => e.pass).length}/${starterRun.examples.length} pass`,
  );
  expect(
    findForbiddenKeys(hiddenOnStarter).length === 0 &&
      !JSON.stringify(hiddenOnStarter).includes(code.solution),
    "Check output carries no solution",
  );

  const broken = await submitAttempt(
    row.id,
    { code: code.starter, explanation: modelExplanation(item) },
    attemptDeps(),
  );
  expect(
    broken.score <= 0.5,
    `a broken submission scores at most 0.5 even with a good explanation (${broken.score.toFixed(2)})`,
  );
  clockNow = dayOffset(0, 1);
  const good = await submitAttempt(
    row.id,
    { code: code.solution, explanation: modelExplanation(item) },
    attemptDeps(),
  );
  expect(
    good.score >= 0.8 && good.code?.scoreParts.allPassed === true,
    `the reference solution with a good explanation scores at least 0.8 (${good.score.toFixed(2)})`,
  );
}

// ─── Mastery path ────────────────────────────────────────────────────────────

const DAY_MS = 24 * 3_600_000;
const HOUR_MS = 3_600_000;
const POOR_ANSWER = "I am not sure. I think it is something related to how JavaScript works.";
const MAX_PRACTICE_ROUNDS = 4;
// Simulated learner days are anchored in the past so nothing is ever dated in the future.
const clockBase = Date.now() - 8 * DAY_MS;
let clockNow = new Date(clockBase);
const dayOffset = (days: number, hours = 0) =>
  new Date(clockBase + days * DAY_MS + hours * HOUR_MS);

// Counts every grading call so the smoke can prove rule-graded answers (multiple choice,
// predict_output) never reach the model.
let gradingCalls = 0;
const countingClient: LlmClient = {
  generate: (request) => {
    gradingCalls += 1;
    return getLlmClient().generate(request);
  },
};

const attemptDeps = () => ({
  db,
  client: countingClient,
  model: getConfig().models.grading,
  clock: () => clockNow,
});
const assessmentDeps = (): AssessmentDeps => ({
  db,
  clock: () => clockNow,
  enqueue: enqueueGenerationJob,
  client: countingClient,
  model: getConfig().models.grading,
});
const reviewDeps = (): ReviewDeps => ({
  db,
  clock: () => clockNow,
  enqueue: enqueueGenerationJob,
  client: countingClient,
  model: getConfig().models.grading,
});

type StoredItem = { id: string; item: QuizItem };

async function itemsIn(scope: SQL, moduleId: string): Promise<StoredItem[]> {
  const rows = await db
    .select({ id: activities.id, payload: activities.payload })
    .from(activities)
    .where(and(eq(activities.moduleId, moduleId), scope))
    .orderBy(asc(activities.position));
  return rows.map((r) => ({ id: r.id, item: r.payload as unknown as QuizItem }));
}

/** The model answer's prose, padded with the rubric when it is shorter than the explanation minimum. */
const modelExplanation = (item: QuizItem) => {
  const minWords = getConfig().codeChallenges.explanationMinWords;
  return countWords(item.answer) >= minWords ? item.answer : `${item.answer} ${item.rubric.full}`;
};
const POOR_CODE_EXPLANATION =
  "I am not sure how this works. I think it is something related to how JavaScript handles things, but I could not really say why.";

const modelAnswer = (item: QuizItem) =>
  item.kind === "multiple_choice"
    ? { optionIndex: item.options!.findIndex((o) => o.correct) }
    : item.kind === "multi_select"
      ? {
          optionIndexes: item
            .options!.map((o, index) => (o.correct ? index : -1))
            .filter((index) => index >= 0),
        }
      : item.kind === "code_challenge"
        ? { code: item.code!.solution, explanation: modelExplanation(item) }
        : item.kind === "predict_output"
          ? { output: item.predict!.expected_output.join("\n") }
          : { text: item.answer };
const poorAnswer = (item: QuizItem) =>
  item.kind === "multiple_choice"
    ? { optionIndex: item.options!.findIndex((o) => !o.correct) }
    : item.kind === "multi_select"
      ? { optionIndexes: [item.options!.findIndex((o) => !o.correct)] }
      : item.kind === "code_challenge"
        ? { code: item.code!.starter, explanation: POOR_CODE_EXPLANATION }
        : item.kind === "predict_output"
          ? { output: "I have no idea what this prints" }
          : { text: POOR_ANSWER };

async function practise(items: StoredItem[]): Promise<void> {
  for (const { id, item } of items) await submitAttempt(id, modelAnswer(item), attemptDeps());
}

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter(Boolean),
  );
function overlap(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.max(1, new Set([...x, ...y]).size);
}
const maxOverlap = (prompts: string[], against: string[]) =>
  Math.max(0, ...prompts.map((p) => Math.max(0, ...against.map((a) => overlap(p, a)))));

async function waitForAssessment(assessmentId: string, waitMs: number) {
  return poll(
    "assessment status",
    waitMs,
    async () => (await db.select().from(assessments).where(eq(assessments.id, assessmentId)))[0]!,
    (a) => a.status !== "generating",
  );
}

async function refused(what: string, call: () => Promise<unknown>): Promise<string | null> {
  try {
    await call();
  } catch (error) {
    if (error instanceof ServiceError) return error.message;
    throw error;
  }
  failures.push(`${what} was not refused`);
  return null;
}

type PathModules = Awaited<ReturnType<typeof getLearningPath>>["modules"];

async function runMasteryPath(topicId: string, modules: PathModules, waitMs: number) {
  const module1 = modules[0]!;
  const module2 = modules[1];
  expect(Boolean(module2), `path has a second module to gate (${modules.length} modules)`);

  step("Gate: later modules are locked");
  expect(module1.state === "open", `module 1 is open (${module1.state})`);
  if (module2) {
    expect(module2.state === "locked", `module 2 is locked (${module2.state})`);
    expect(
      (await refused("module 2 quiz", () => generateModuleQuiz(module2.id))) !== null,
      "generating the module 2 quiz is refused",
    );
    expect(
      (await refused("module 2 study guide", () => ensureStudyGuide(module2.id))) !== null,
      "module 2 study guide is refused",
    );
  }

  step("Study guide for module 1");
  clockNow = dayOffset(0);
  await ensureStudyGuide(module1.id);
  const guide = await timed("study guide", () =>
    poll(
      "study guide",
      waitMs,
      async () => getStudyGuide(module1.id),
      (g) => g.status === "ready" || g.status === "failed",
    ),
  );
  expect(
    guide.status === "ready",
    `study guide ready (${guide.status}${guide.error ? `: ${guide.error}` : ""})`,
  );
  if (guide.guide) {
    expect(guide.guide.keyTerms.length > 0, `guide has ${guide.guide.keyTerms.length} key terms`);
    expect(
      findForbiddenKeys(guide.guide).length === 0,
      "study guide contains no answer/rubric keys",
    );
  }

  step("Practise to readiness over two simulated days");
  const practice = await itemsIn(initialPracticeActivities(), module1.id);
  checkPredictOutput(practice);
  clockNow = dayOffset(0, 1);
  const callsBeforePractice = gradingCalls;
  await practise(practice);
  const predictCount = practice.filter((i) => i.item.kind === "predict_output").length;
  const modelGraded = practice.filter((i) => !isRuleGradedKind(i.item.kind)).length;
  expect(
    gradingCalls - callsBeforePractice <= modelGraded * 2,
    `rule-graded items (multiple choice, ${predictCount} predict_output) made no model call (${gradingCalls - callsBeforePractice} calls for ${modelGraded} model-graded items)`,
  );
  clockNow = dayOffset(1);
  await practise(practice);
  let progress = await getModuleProgress(module1.id, assessmentDeps());
  if (!progress.readiness.ready) {
    console.log("  not ready after the initial quiz; requesting targeted practice");
    const { requestPracticeSet } = await import("@/server/services/assessments");
    const { practiceSetId } = await requestPracticeSet(module1.id, undefined, assessmentDeps());
    await poll(
      "targeted practice set",
      waitMs,
      async () =>
        (await db.select().from(practiceSets).where(eq(practiceSets.id, practiceSetId)))[0]!,
      (s) => s.status !== "generating",
    );
    const setItems = await itemsIn(practiceSetActivities(practiceSetId), module1.id);
    logKinds(
      "targeted practice set",
      setItems.map((i) => i.item.kind),
    );
    await checkMultiSelect("targeted practice set", setItems);
    clockNow = dayOffset(2);
    await practise(setItems);
    clockNow = dayOffset(2, 2);
    await practise(setItems);
    progress = await getModuleProgress(module1.id, assessmentDeps());
  }
  expect(progress.readiness.ready, "module 1 is ready to assess (every concept meets the rule)");
  if (!progress.readiness.ready) return;
  const practicePrompts = (
    await db
      .select({ payload: activities.payload })
      .from(activities)
      .where(and(eq(activities.moduleId, module1.id), eq(activities.mode, "quiz")))
  ).map((r) => (r.payload as unknown as QuizItem).prompt);

  step("Assessment 1: a deliberate Not Yet");
  clockNow = dayOffset(3);
  const first = (await startAssessment(module1.id, assessmentDeps())).assessmentId;
  const firstRow = await timed("assessment generation", () => waitForAssessment(first, waitMs));
  expect(
    firstRow.status === "in_progress",
    `assessment 1 generated (${firstRow.status}${firstRow.error ? `: ${firstRow.error}` : ""})`,
  );
  if (firstRow.status !== "in_progress") return;
  const items1 = await itemsIn(assessmentActivities(first), module1.id);
  logKinds(
    "assessment 1",
    items1.map((i) => i.item.kind),
  );
  const conceptCoverage = new Set(items1.flatMap((i) => i.item.concepts));
  const written1 = items1.filter(
    (i) => i.item.kind !== "multiple_choice" && i.item.kind !== "multi_select",
  ).length;
  expect(written1 > 0, `assessment 1 has ${items1.length} items, ${written1} written`);
  const codeItems1 = items1.filter((i) => i.item.kind === "code_challenge").length;
  expect(codeItems1 > 0, `assessment 1 includes ${codeItems1} code challenge(s)`);
  expect(
    module1.concepts.every((c) => conceptCoverage.has(c.slug)),
    `assessment 1 covers every module concept (${[...conceptCoverage].join(", ")})`,
  );
  const overlap1 = maxOverlap(
    items1.map((i) => i.item.prompt),
    practicePrompts,
  );
  expect(
    overlap1 < 0.8,
    `assessment 1 prompts do not repeat practice (max word overlap ${overlap1.toFixed(2)})`,
  );

  const weakSlug = module1.concepts.at(-1)!.slug;
  // Fail only items that test the weak concept alone, so other concepts keep their good scores.
  const weakItems = items1.filter(
    (i) => i.item.concepts.length === 1 && i.item.concepts[0] === weakSlug,
  );
  const failOn = new Set(
    (weakItems.length > 0
      ? weakItems
      : items1.filter((i) => i.item.concepts.includes(weakSlug))
    ).map((i) => i.id),
  );
  let graded = 0;
  for (const { id, item } of items1) {
    const poor = failOn.has(id);
    const saved = await answerAssessmentItem(
      first,
      id,
      poor ? poorAnswer(item) : modelAnswer(item),
      assessmentDeps(),
    );
    if (findForbiddenKeys(saved).length > 0 || "score" in saved) graded += 1;
  }
  expect(graded === 0, "answering an assessment item reveals no grade or answer");
  clockNow = dayOffset(3, 1);
  const notYet = await submitAssessment(first, assessmentDeps());
  expect(
    notYet.status === "not_yet",
    `assessment 1 outcome is Not Yet (${notYet.status}, overall ${notYet.outcome?.overall?.toFixed(2)})`,
  );
  expect(
    notYet.outcome?.weakConcepts?.includes(weakSlug) === true,
    `weak concepts include ${weakSlug} (${notYet.outcome?.weakConcepts?.join(", ")})`,
  );
  expect(
    Boolean(notYet.retakeAvailableAt),
    `cooldown set (retake at ${notYet.retakeAvailableAt?.toISOString()})`,
  );
  const prescription = notYet.outcome?.prescription;
  expect(
    (prescription?.weakConcepts.length ?? 0) > 0 && Boolean(prescription?.practiceSet?.id),
    "prescription lists weak concepts and queued a practice set",
  );
  console.log(
    "  prescription:",
    JSON.stringify(
      prescription?.weakConcepts.map((w) => ({
        slug: w.slug,
        reread: w.reread.map((r) => r.label),
      })),
    ),
  );

  step("Cooldown and prescription");
  expect(
    (await refused("retake during cooldown", () =>
      startAssessment(module1.id, assessmentDeps()),
    )) !== null,
    "a retake inside the 24 h cooldown is refused",
  );
  const setId = prescription!.practiceSet!.id;
  const set = await timed("prescription practice set", () =>
    poll(
      "prescription practice set",
      waitMs,
      async () => (await db.select().from(practiceSets).where(eq(practiceSets.id, setId)))[0]!,
      (s) => s.status !== "generating",
    ),
  );
  expect(
    set.status === "ready",
    `prescription practice set ready (${set.status}${set.error ? `: ${set.error}` : ""})`,
  );
  if (set.status !== "ready") return;
  const setItems = await itemsIn(practiceSetActivities(setId), module1.id);
  logKinds(
    "prescription practice set",
    setItems.map((i) => i.item.kind),
  );
  await checkMultiSelect("prescription practice set", setItems);
  const overlapSet = maxOverlap(
    setItems.map((i) => i.item.prompt),
    [...practicePrompts, ...items1.map((i) => i.item.prompt)],
  );
  expect(
    overlapSet < 0.8,
    `prescription items are new (max word overlap ${overlapSet.toFixed(2)})`,
  );

  // Work the prescription after the cooldown: written answers, repeated until the weak concept
  // is back above the mastery rule.
  let retake = (await getModuleProgress(module1.id, assessmentDeps())).retake;
  for (let round = 0; round < MAX_PRACTICE_ROUNDS && !retake?.allowed; round++) {
    clockNow = dayOffset(4, 2 + round);
    await practise(setItems);
    retake = (await getModuleProgress(module1.id, assessmentDeps())).retake;
  }
  expect(
    retake?.allowed === true,
    `retake allowed after the prescription (${retake?.reasons.join("; ") || "no reasons"})`,
  );
  if (!retake?.allowed) return;

  step("Assessment 2: retake with new questions, then Pass");
  clockNow = dayOffset(5);
  const second = (await startAssessment(module1.id, assessmentDeps())).assessmentId;
  const secondRow = await timed("retake generation", () => waitForAssessment(second, waitMs));
  expect(
    secondRow.status === "in_progress",
    `assessment 2 generated (${secondRow.status}${secondRow.error ? `: ${secondRow.error}` : ""})`,
  );
  if (secondRow.status !== "in_progress") return;
  const items2 = await itemsIn(assessmentActivities(second), module1.id);
  logKinds(
    "assessment 2",
    items2.map((i) => i.item.kind),
  );
  const earlier = [
    ...practicePrompts,
    ...items1.map((i) => i.item.prompt),
    ...setItems.map((i) => i.item.prompt),
  ];
  const overlap2 = maxOverlap(
    items2.map((i) => i.item.prompt),
    earlier,
  );
  expect(
    items2.every(
      (i) =>
        !earlier.some(
          (p) => words(p).size === words(i.item.prompt).size && overlap(p, i.item.prompt) === 1,
        ),
    ) && overlap2 < 0.8,
    `retake questions are new (max word overlap ${overlap2.toFixed(2)} against ${earlier.length} earlier prompts)`,
  );
  for (const { id, item } of items2)
    await answerAssessmentItem(second, id, modelAnswer(item), assessmentDeps());
  clockNow = dayOffset(5, 1);
  const passed = await submitAssessment(second, assessmentDeps());
  expect(
    passed.status === "passed",
    `assessment 2 outcome is Pass (${passed.status}, overall ${passed.outcome?.overall?.toFixed(2)})`,
  );

  step("Next module unlocks");
  const after = await getLearningPath(topicId);
  expect(
    after.modules[0]!.state === "mastered" && Boolean(after.modules[0]!.masteredAt),
    "module 1 is mastered with a recorded date",
  );
  if (module2) {
    const m2 = after.modules[1]!;
    expect(
      m2.state !== "locked",
      `module 2 is no longer locked (${m2.state}${m2.reasons.length ? `: ${m2.reasons.join("; ")}` : ""})`,
    );
  }
  const final = await getAssessment(second, assessmentDeps());
  expect(final.status === "passed", "the passed assessment stays readable");

  await runRetentionPath(topicId, module1, module2, waitMs);
}

/** predict_output is graded by rule: no learner-view answer, exact match 1.0, wrong output below 0.7. */
function checkPredictOutput(practice: StoredItem[]): void {
  step("predict_output: learner view and rule grading");
  const predicts = practice.filter((i) => i.item.kind === "predict_output");
  expect(predicts.length > 0, `the code topic quiz has ${predicts.length} predict_output item(s)`);
  for (const { item } of predicts) {
    const view = toLearnerView(item);
    expect(
      findForbiddenKeys(view).length === 0 && !JSON.stringify(view).includes("expected"),
      "predict_output learner view carries no expected output or answer",
    );
    const expected = item.predict!.expected_output;
    expect(
      scorePredictOutput(expected, expected.join("\n")).score === 1,
      "the stored output scores 1.0",
    );
    expect(
      scorePredictOutput(expected, "I have no idea what this prints").score < 0.7,
      "a wrong output scores below 0.7",
    );
  }
}

const isRuleGradedKind = (kind: QuizItem["kind"]) =>
  kind === "multiple_choice" || kind === "multi_select" || kind === "predict_output";

type ModuleView = PathModules[number];

async function runRetentionPath(
  topicId: string,
  module1: ModuleView,
  module2: ModuleView | undefined,
  waitMs: number,
) {
  const storedItem = async (activityId: string) =>
    (
      await db
        .select({ payload: activities.payload, assessmentId: activities.assessmentId })
        .from(activities)
        .where(eq(activities.id, activityId))
    )[0]!;
  const masteryOf = async (conceptIds: string[]) =>
    db.select().from(conceptMastery).where(inArray(conceptMastery.conceptId, conceptIds));
  const isRuleGraded = (item: QuizItem) => isRuleGradedKind(item.kind);

  step("Review: concepts enroll at Pass with a future due date");
  const moduleConceptRows = await db
    .select({ id: concepts.id, slug: concepts.slug })
    .from(moduleConcepts)
    .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
    .where(eq(moduleConcepts.moduleId, module1.id));
  const conceptIds = moduleConceptRows.map((r) => r.id);
  const enrolled = await masteryOf(conceptIds);
  expect(
    enrolled.length === conceptIds.length &&
      enrolled.every((r) => r.enrolledAt !== null && r.dueAt !== null && r.dueAt > clockNow),
    `all ${conceptIds.length} module concepts are enrolled with a future due date`,
  );
  const beforeQueue = await getReviewQueue({ topicId, clock: () => clockNow }, db);
  expect(
    beforeQueue.enrolledCount === conceptIds.length && beforeQueue.dueCount === 0,
    `nothing is due right after Pass (enrolled ${beforeQueue.enrolledCount}, due ${beforeQueue.dueCount})`,
  );

  step("Review: a session on the simulated clock reuses saved questions");
  const lastDue = Math.max(...enrolled.map((r) => r.dueAt!.getTime()));
  clockNow = new Date(lastDue + HOUR_MS);
  const queue = await getReviewQueue({ topicId, clock: () => clockNow }, db);
  expect(
    queue.dueCount === conceptIds.length,
    `every concept is due once the clock passes the last due date (${queue.dueCount} of ${conceptIds.length})`,
  );
  const callsBeforeStart = gradingCalls;
  const { sessionId } = await startReviewSession({ topicId }, reviewDeps());
  const session = await getReviewSession(sessionId, { db });
  expect(session.items.length > 0, `session has ${session.items.length} reused question(s)`);
  expect(
    findForbiddenKeys(session).length === 0,
    "the review session view carries no answers, rubrics or expected output",
  );
  for (const row of session.items) {
    const stored = await storedItem(row.activityId);
    expect(stored.assessmentId === null, "review never reuses assessment questions");
  }
  expect(gradingCalls === callsBeforeStart, "starting a review makes no model call");

  step("Review: answers move the schedule; rule-graded items need no grading call");
  const planned = await Promise.all(
    session.items.map(async (row) => ({
      row,
      item: (await storedItem(row.activityId)).payload as unknown as QuizItem,
    })),
  );
  const cheap = planned.filter((p) => isRuleGraded(p.item));
  const answerable = cheap.length > 0 ? cheap : planned.slice(0, 1);
  const target = answerable[0]!;
  const targetConceptId = target.row.concept.id;
  const targetSlug = target.row.concept.slug;
  const callsBeforeAnswers = gradingCalls;
  for (const p of answerable) {
    const wrong = p === target;
    await submitReviewAnswer(
      sessionId,
      p.row.itemId,
      wrong ? poorAnswer(p.item) : modelAnswer(p.item),
      reviewDeps(),
    );
  }
  if (cheap.length > 0) {
    expect(
      gradingCalls === callsBeforeAnswers,
      "multiple choice and predict_output review answers made no grading call",
    );
  }
  const answeredIds = answerable.map((p) => p.row.concept.id);
  const afterAnswers = await masteryOf(answeredIds);
  expect(
    afterAnswers.every((r) => r.dueAt !== null && r.dueAt > clockNow),
    "every reviewed concept has a due date after the review",
  );
  const targetRow = afterAnswers.find((r) => r.conceptId === targetConceptId)!;
  expect(
    targetRow.reviewMisses === 1 && targetRow.needsWorkSince === null,
    `one miss on ${targetSlug} counts but does not flag needs work (misses ${targetRow.reviewMisses})`,
  );
  const summary = await completeReviewSession(sessionId, { db, clock: () => clockNow });
  expect(summary.total === session.items.length, "the first review session completed");

  step("Review: a second miss flags needs work; the gate does not move");
  clockNow = new Date(clockNow.getTime() + 4 * DAY_MS);
  const second = await startReviewSession({ topicId }, reviewDeps());
  expect(!second.resumed, "a new session opened after the first completed");
  const session2 = await getReviewSession(second.sessionId, { db });
  const again = session2.items.find((i) => i.concept.id === targetConceptId);
  expect(Boolean(again), `${targetSlug} is due again with a saved question`);
  if (!again) return;
  const againItem = (await storedItem(again.activityId)).payload as unknown as QuizItem;
  const answer2 = await submitReviewAnswer(
    second.sessionId,
    again.itemId,
    poorAnswer(againItem),
    reviewDeps(),
  );
  const [flagged] = await masteryOf([targetConceptId]);
  expect(
    flagged!.needsWorkSince !== null && flagged!.reviewMisses >= 2,
    `two consecutive misses flag ${targetSlug} as needs work`,
  );
  expect(
    answer2.result.score < 0.7,
    `the missed review answer scored below 0.7 (${answer2.result.score})`,
  );
  await completeReviewSession(second.sessionId, { db, clock: () => clockNow });
  const gated = await getLearningPath(topicId);
  expect(
    gated.modules[0]!.state === "mastered" && Boolean(gated.modules[0]!.masteredAt),
    "module 1 stays mastered after the lapse",
  );
  if (module2) {
    expect(
      gated.modules[1]!.state !== "locked",
      `module 2 stays open after the lapse (${gated.modules[1]!.state})`,
    );
  }
  const debt = (await getReviewQueue({ topicId, clock: () => clockNow }, db)).debt;
  expect(debt.needsWork >= 1, `review debt counts the needs-work concept (${debt.needsWork})`);

  step("Refresher: practice for the needs-work concept clears the flag");
  const refresher = await getModuleRefresher(module1.id, db);
  expect(
    refresher.concepts.some((c) => c.name.length > 0),
    `the module refresher lists ${refresher.concepts.length} concept(s)`,
  );
  const dueBefore = flagged!.dueAt!.getTime();
  const { practiceSetId } = await requestRefresherSet(module1.id, reviewDeps());
  const refresherSet = await timed("refresher set", () =>
    poll(
      "refresher set",
      waitMs,
      async () =>
        (await db.select().from(practiceSets).where(eq(practiceSets.id, practiceSetId)))[0]!,
      (s) => s.status !== "generating",
    ),
  );
  expect(
    refresherSet.status === "ready" && refresherSet.reason === "refresher",
    `refresher set ready (${refresherSet.status}${refresherSet.error ? `: ${refresherSet.error}` : ""})`,
  );
  if (refresherSet.status !== "ready") return;
  const refresherItems = await itemsIn(practiceSetActivities(practiceSetId), module1.id);
  logKinds(
    "refresher set",
    refresherItems.map((i) => i.item.kind),
  );
  await checkMultiSelect("refresher set", refresherItems);
  const forTarget = refresherItems.filter((i) => i.item.concepts.includes(targetSlug));
  const pick = forTarget.find((i) => isRuleGraded(i.item)) ?? forTarget[0];
  expect(Boolean(pick), `the refresher set has a question on ${targetSlug}`);
  if (!pick) return;
  clockNow = new Date(clockNow.getTime() + HOUR_MS);
  const attempt = await submitAttempt(pick.id, modelAnswer(pick.item), attemptDeps());
  expect(
    attempt.score >= 0.8,
    `the refresher answer passes the mastery threshold (${attempt.score})`,
  );
  const [cleared] = await masteryOf([targetConceptId]);
  expect(cleared!.needsWorkSince === null, "a passing attempt clears needs work");
  expect(
    cleared!.dueAt!.getTime() === dueBefore,
    "practice does not move the review schedule for an enrolled concept",
  );
  console.log(`  grading calls this run: ${gradingCalls}`);
  if (!multiSelectChecked) {
    console.log("  note: no multi_select item was generated in this run, so it was not exercised");
  }
}

async function printGenerations(topicId: string): Promise<void> {
  const rows = await db
    .select()
    .from(generations)
    .where(eq(generations.topicId, topicId))
    .orderBy(asc(generations.createdAt));
  console.log("\n== Generations");
  for (const g of rows) {
    console.log(
      `  ${g.stage.padEnd(16)} ${g.model.padEnd(18)} in ${g.inputTokens} out ${g.outputTokens} cache_read ${g.cacheReadTokens} cache_write ${g.cacheWriteTokens} ` +
        `${g.latencyMs} ms attempts ${g.attempts} valid ${g.validationOk} est $${g.estCostUsd ?? "n/a"}`,
    );
  }
  expect(
    rows.length > 0 && rows.every((g) => g.validationOk),
    "every generation row passed validation",
  );
}

async function main(): Promise<void> {
  let topicId: string | undefined;
  try {
    ({ topicId } = await run());
    await printGenerations(topicId);
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
    console.error("\nSmoke run aborted:", error);
  } finally {
    if (topicId) {
      if (KEEP)
        console.log(
          `\nKept topic ${topicId} (open http://127.0.0.1:${getConfig().port}/topics/${topicId})`,
        );
      else await deleteTopic(topicId).catch((e) => console.error("cleanup failed:", e));
    }
    const boss = await getBoss().catch(() => undefined);
    await boss?.stop({ graceful: false, timeout: 5_000 }).catch(() => undefined);
    await shutdownCodePool().catch(() => undefined);
    await pool.end().catch(() => undefined);
  }

  console.log("\n== Summary");
  for (const [name, ms] of Object.entries(timings))
    console.log(`  ${name}: ${(ms / 1000).toFixed(1)} s`);
  console.log(`  total: ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
  if (failures.length > 0) {
    console.log(`\nSMOKE FAILED (${failures.length}):`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log("\nSMOKE PASSED");
  process.exit(0);
}

void main();
