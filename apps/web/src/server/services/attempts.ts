// Service layer: attempts.
// Grades one answer to one quiz item (multiple choice by rule, written kinds by Claude against
// the rubric), saves the attempt and updates concept mastery in the same transaction.
// Grading is synchronous: the learner is waiting, and a local call takes a few seconds.
import { CODE_LIMITS, MULTI_SELECT_OPTIONS, type QuizItem } from "contracts";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getConfig } from "@/config";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  activities,
  activityConcepts,
  attempts,
  learningPaths,
  misconceptions,
  pathModules,
  sourceChunks,
  sources,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { dbRecorder } from "@/server/generation/stages";
import { getLlmClient } from "@/server/llm/client";
import { LlmError } from "@/server/llm/errors";
import { GenerationValidationError, type GenerationDeps } from "@/server/llm/generate";
import {
  gradeCodeExplanation,
  gradeWrittenAnswer,
  type CodeExplanationInput,
  type ModelGrade,
} from "@/server/llm/grade";
import type { LlmClient } from "@/server/llm/types";
import { codeChallengeScore, type CodeScoreParts } from "@/server/progress/code-score";
import { multiSelectPickError, scoreMultiSelect } from "@/server/progress/multi-select-score";
import {
  isBlankOutput,
  scorePredictOutput,
  type PredictLineComparison,
} from "@/server/progress/predict-score";
import {
  countWords,
  defaultCodeRunner,
  parseCode,
  runHiddenTests,
  type CodeRunner,
  type FirstFailure,
} from "./code-challenges";
import { applyAttemptToMastery } from "./mastery";
import { requireLessonsRead } from "./lessons";
import { requireModuleUnlocked } from "./module-progress";

export const ANSWER_MAX = 4000;
const GRADING_TIMEOUT_MS = 120_000;

/**
 * `{ text }` for written kinds, `{ optionIndex }` for multiple choice, `{ optionIndexes }` for
 * select all (multi_select), `{ code, explanation }` for a
 * code challenge, `{ output }` for predict_output.
 */
export const attemptResponseSchema = z.union([
  z.strictObject({
    text: z
      .string()
      .trim()
      .min(1, "Write an answer first.")
      .max(ANSWER_MAX, `Keep your answer under ${ANSWER_MAX} characters.`),
  }),
  z.strictObject({ optionIndex: z.number().int().min(0) }),
  /** multi_select: every option the learner ticked (checked for range and duplicates on grading). */
  z.strictObject({
    optionIndexes: z
      .array(z.number().int().min(0))
      .min(1, "Pick at least one option.")
      .max(MULTI_SELECT_OPTIONS.max, "Pick only from the listed options."),
  }),
  /** A code challenge: the learner's code plus a written explanation of why it works. */
  z.strictObject({
    code: z.string().max(CODE_LIMITS.codeBytes, "Your code is too long."),
    explanation: z
      .string()
      .trim()
      .max(ANSWER_MAX, `Keep your explanation under ${ANSWER_MAX} characters.`),
  }),
  /**
   * predict_output: the exact printed lines. Not trimmed, because leading spaces on the first line
   * are significant; the grader normalises trailing whitespace and blank lines itself.
   */
  z.strictObject({
    output: z.string().max(ANSWER_MAX, `Keep your answer under ${ANSWER_MAX} characters.`),
  }),
]);
export type AttemptResponse = z.infer<typeof attemptResponseSchema>;

export type Reread = { chunkId: string; sourceId: string; position: number; label: string };

export type Reveal = {
  answer: string;
  rubric: QuizItem["rubric"];
  /** Multiple choice only. */
  correctOptionIndex?: number;
  /** multi_select only: every correct option. */
  correctOptionIndexes?: number[];
  /** Multiple choice, wrong pick only: the misconception behind the chosen option. */
  misconceptionForChosen?: { statement: string; correction: string | null };
  /** Code challenges: the reference solution. */
  solution?: string;
  /** predict_output: the real printed lines (verified in the sandbox at generation time). */
  expectedOutput?: string[];
};

/** What a graded multi_select answer adds to the result: every option, marked. */
export type MultiSelectAttemptDetails = {
  options: {
    index: number;
    text: string;
    picked: boolean;
    correct: boolean;
    /** A wrong option the learner picked: the misconception it reflects, when known. */
    misconception?: { statement: string; correction: string | null };
  }[];
  correctPicks: number;
  wrongPicks: number;
  correctCount: number;
};

/** What a graded predict_output answer adds to the result: the line-by-line comparison. */
export type PredictAttemptDetails = {
  /** One row per line of the longer side; null means that side has no line there. */
  lines: PredictLineComparison[];
  /** Expected lines matched in place. */
  matched: number;
  /** Expected line count. */
  total: number;
};

/** What a graded code challenge adds to the result. */
export type CodeAttemptDetails = {
  tests: {
    passed: number;
    total: number;
    /** The sandbox stopped before every test ran; the tests count as failed. */
    couldNotFinish: boolean;
    firstFailure?: FirstFailure;
  };
  scoreParts: CodeScoreParts;
};

export type AttemptResult = {
  attemptId: string;
  createdAt: Date;
  response: AttemptResponse;
  score: number;
  feedback: string;
  conceptsShown: string[];
  conceptsMissed: string[];
  /** Where to re-read; always present when score < 0.7. */
  reread?: Reread;
  gradedBy: "rule" | "model";
  reveal: Reveal;
  /** Code challenges only. */
  code?: CodeAttemptDetails;
  /** predict_output only. */
  predict?: PredictAttemptDetails;
  /** multi_select only. */
  multiSelect?: MultiSelectAttemptDetails;
};

/** What `attempts.feedback` holds. */
type StoredFeedback = {
  feedback: string;
  conceptsShown: string[];
  conceptsMissed: string[];
  reread: Reread | null;
  gradedBy: "rule" | "model";
  misconceptionForChosen: Reveal["misconceptionForChosen"] | null;
  code?: CodeAttemptDetails;
  predict?: PredictAttemptDetails;
  multiSelect?: MultiSelectAttemptDetails;
};

type Grade = Omit<StoredFeedback, "reread"> & {
  score: number;
  rereadChunk: { chunkId: string; label: string } | null;
};

function revealFor(item: QuizItem, stored: StoredFeedback): Reveal {
  const multi = item.kind === "multi_select";
  const correctIndex = multi ? undefined : item.options?.findIndex((o) => o.correct);
  return {
    answer: item.answer,
    rubric: item.rubric,
    ...(correctIndex !== undefined && correctIndex >= 0
      ? { correctOptionIndex: correctIndex }
      : {}),
    ...(multi && item.options
      ? {
          correctOptionIndexes: item.options.flatMap((o, i) => (o.correct ? [i] : [])),
        }
      : {}),
    ...(stored.misconceptionForChosen
      ? { misconceptionForChosen: stored.misconceptionForChosen }
      : {}),
    ...(item.code ? { solution: item.code.solution } : {}),
    ...(item.predict ? { expectedOutput: [...item.predict.expected_output] } : {}),
  };
}

/** Builds the result shape from a stored attempt row (also used by getModuleQuiz). */
export function toAttemptResult(row: typeof attempts.$inferSelect, item: QuizItem): AttemptResult {
  const stored = row.feedback as unknown as StoredFeedback;
  return {
    attemptId: row.id,
    createdAt: row.createdAt,
    response: row.response as AttemptResponse,
    score: row.score,
    feedback: stored.feedback,
    conceptsShown: stored.conceptsShown ?? [],
    conceptsMissed: stored.conceptsMissed ?? [],
    ...(stored.reread ? { reread: stored.reread } : {}),
    gradedBy: stored.gradedBy,
    reveal: revealFor(item, stored),
    ...(stored.code ? { code: stored.code } : {}),
    ...(stored.multiSelect ? { multiSelect: stored.multiSelect } : {}),
    ...(stored.predict ? { predict: stored.predict } : {}),
  };
}

export type AttemptDeps = {
  db: Db;
  client: LlmClient;
  model: string;
  /**
   * Source of "now" for the attempt timestamp and the mastery update. Defaults to the real clock;
   * tests and the smoke script inject one so cooldowns and the distinct-days rule need no waiting.
   */
  clock?: () => Date;
  /** Runs learner code in the sandbox. Defaults to the web process's RunnerPool. */
  runCode?: CodeRunner;
  /** Grades a code challenge's written explanation. Defaults to the grading model. */
  gradeExplanation?: (input: CodeExplanationInput, deps: GenerationDeps) => Promise<ModelGrade>;
};

const defaultDeps = (): AttemptDeps => ({
  db: defaultDb,
  client: getLlmClient(),
  model: getConfig().models.grading,
  clock: () => new Date(),
});

async function loadActivity(db: Db, activityId: string) {
  const [row] = await db
    .select({
      id: activities.id,
      payload: activities.payload,
      moduleId: activities.moduleId,
      mode: activities.mode,
      topicId: learningPaths.topicId,
    })
    .from(activities)
    .innerJoin(pathModules, eq(pathModules.id, activities.moduleId))
    .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
    .where(eq(activities.id, activityId));
  if (!row) throw new ServiceError("That question does not exist.", "not_found");
  return { ...row, item: row.payload as unknown as QuizItem };
}

async function conceptIdsFor(db: Db, activityId: string): Promise<string[]> {
  const rows = await db
    .select({ conceptId: activityConcepts.conceptId })
    .from(activityConcepts)
    .where(eq(activityConcepts.activityId, activityId));
  return rows.map((r) => r.conceptId);
}

// ─── Multiple choice: deterministic ──────────────────────────────────────────

/** Option texts are often fragments; end them with a period before another sentence follows. */
const asSentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

async function gradeMultipleChoice(
  db: Db,
  item: QuizItem,
  conceptIds: string[],
  optionIndex: number,
): Promise<Grade> {
  const options = item.options ?? [];
  const chosen = options[optionIndex];
  if (!chosen) throw new ServiceError("Pick one of the listed options.");
  const correct = options.find((o) => o.correct);

  if (chosen.correct) {
    return {
      score: 1,
      feedback: "Correct.",
      conceptsShown: item.concepts,
      conceptsMissed: [],
      rereadChunk: null,
      gradedBy: "rule",
      misconceptionForChosen: null,
    };
  }

  let misconception: Reveal["misconceptionForChosen"] | null = null;
  if (chosen.misconception) {
    const known = conceptIds.length
      ? await db
          .select({ statement: misconceptions.statement, correction: misconceptions.correction })
          .from(misconceptions)
          .where(inArray(misconceptions.conceptId, conceptIds))
      : [];
    const match = known.find((m) => m.statement.trim() === chosen.misconception!.trim());
    misconception = { statement: chosen.misconception, correction: match?.correction ?? null };
  }
  const firstAnchor = item.anchors[0];
  return {
    score: 0,
    feedback: [
      `Not quite. The correct answer is: ${asSentence(correct?.text ?? item.answer)}`,
      misconception?.correction ?? "",
    ]
      .filter(Boolean)
      .join(" "),
    conceptsShown: [],
    conceptsMissed: item.concepts,
    rereadChunk: firstAnchor ? { chunkId: firstAnchor.chunk_id, label: firstAnchor.label } : null,
    gradedBy: "rule",
    misconceptionForChosen: misconception,
  };
}

// ─── Select all that apply: deterministic ────────────────────────────────────

/** The concept's known correction for each misconception statement (matched by exact text). */
async function misconceptionCorrections(
  db: Db,
  conceptIds: string[],
): Promise<Map<string, string | null>> {
  if (conceptIds.length === 0) return new Map();
  const rows = await db
    .select({ statement: misconceptions.statement, correction: misconceptions.correction })
    .from(misconceptions)
    .where(inArray(misconceptions.conceptId, conceptIds));
  return new Map(rows.map((r) => [r.statement.trim(), r.correction]));
}

/**
 * Grades a multi_select answer by rule (see progress/multi-select-score.ts), with no model call.
 * Feedback names how many right answers were picked, lists the right answers when any were missed,
 * and adds the correction for every wrong option picked.
 */
export async function gradeMultiSelect(
  db: Db,
  item: QuizItem,
  conceptIds: string[],
  optionIndexes: number[],
): Promise<Grade> {
  const options = item.options ?? [];
  const pickError = multiSelectPickError(optionIndexes, options.length);
  if (pickError) throw new ServiceError(pickError);
  const result = scoreMultiSelect(
    options.map((o) => o.correct),
    optionIndexes,
  );
  const picked = new Set(optionIndexes);
  const wrongPicked = options.filter((o, i) => picked.has(i) && !o.correct);
  const corrections = wrongPicked.some((o) => o.misconception)
    ? await misconceptionCorrections(db, conceptIds)
    : new Map<string, string | null>();

  const details: MultiSelectAttemptDetails = {
    options: options.map((o, index) => {
      const isPicked = picked.has(index);
      const misconception =
        isPicked && !o.correct && o.misconception
          ? {
              statement: o.misconception,
              correction: corrections.get(o.misconception.trim()) ?? null,
            }
          : undefined;
      return {
        index,
        text: o.text,
        picked: isPicked,
        correct: o.correct,
        ...(misconception ? { misconception } : {}),
      };
    }),
    correctPicks: result.correctPicks,
    wrongPicks: result.wrongPicks,
    correctCount: result.correctCount,
  };

  if (result.exact) {
    return {
      score: 1,
      feedback: `Correct: you picked all ${result.correctCount} right answers.`,
      conceptsShown: item.concepts,
      conceptsMissed: [],
      rereadChunk: null,
      gradedBy: "rule",
      misconceptionForChosen: null,
      multiSelect: details,
    };
  }

  const rightTexts = options.filter((o) => o.correct).map((o) => asSentence(o.text).slice(0, -1));
  const wrongPart =
    result.wrongPicks === 0
      ? ""
      : ` and ${result.wrongPicks} wrong one${result.wrongPicks === 1 ? "" : "s"}`;
  const fixes = details.options
    .map((o) => o.misconception?.correction)
    .filter((c): c is string => Boolean(c));
  const firstAnchor = item.anchors[0];
  return {
    score: result.score,
    feedback: [
      `Not quite. You picked ${result.correctPicks} of ${result.correctCount} right answers${wrongPart}.`,
      `The right answers are: ${rightTexts.join("; ")}.`,
      ...fixes,
    ].join(" "),
    conceptsShown: [],
    conceptsMissed: item.concepts,
    rereadChunk: firstAnchor ? { chunkId: firstAnchor.chunk_id, label: firstAnchor.label } : null,
    gradedBy: "rule",
    misconceptionForChosen: null,
    multiSelect: details,
  };
}

// ─── Predict the output: deterministic ───────────────────────────────────────

const quoteLine = (line: string | null) => (line === null ? "nothing" : `"${line}"`);

/**
 * Exact line comparison against the sandbox-verified output. No model call. The feedback names the
 * first wrong line and adds the explanation; the full comparison travels in `predict`.
 */
export function gradePredictOutput(item: QuizItem, output: string): Grade {
  const predict = item.predict;
  if (!predict) throw new ServiceError("That question is missing its program.");
  if (isBlankOutput(output)) {
    throw new ServiceError("Type the output first, one line per printed line.");
  }
  const result = scorePredictOutput(predict.expected_output, output);
  const details: PredictAttemptDetails = {
    lines: result.lines,
    matched: result.matched,
    total: result.total,
  };
  if (result.exact) {
    return {
      score: 1,
      feedback: `Correct: that is exactly what it prints. ${item.answer}`,
      conceptsShown: item.concepts,
      conceptsMissed: [],
      rereadChunk: null,
      gradedBy: "rule",
      misconceptionForChosen: null,
      predict: details,
    };
  }
  const firstMiss = result.lines.findIndex((l) => !l.match);
  const miss = result.lines[firstMiss]!;
  const tally =
    result.matched === result.total
      ? `All ${result.total} lines match, but you added ${result.lines.length - result.total} more.`
      : `${result.matched} of ${result.total} line${result.total === 1 ? "" : "s"} match.`;
  const where =
    result.matched === result.total
      ? ""
      : ` Line ${firstMiss + 1}: you wrote ${quoteLine(miss.got)}, the program prints ${quoteLine(miss.expected)}.`;
  const firstAnchor = item.anchors[0];
  return {
    score: result.score,
    feedback: `Not quite. ${tally}${where} ${item.answer}`,
    conceptsShown: [],
    conceptsMissed: item.concepts,
    rereadChunk: firstAnchor ? { chunkId: firstAnchor.chunk_id, label: firstAnchor.label } : null,
    gradedBy: "rule",
    misconceptionForChosen: null,
    predict: details,
  };
}

// ─── Written answers: Claude with the rubric ─────────────────────────────────

/** Grading failures are shown to the learner; the answer is not saved, so they can resubmit. */
export function gradingFailureMessage(error: unknown): string | null {
  const notSaved = "Your answer was not saved; submit it again";
  if (error instanceof LlmError) {
    switch (error.kind) {
      case "usage_limit":
        return `Claude's usage limit was reached, so this answer could not be graded. ${notSaved} later.`;
      case "overloaded":
      case "timeout":
        return `Claude could not grade this answer just now. ${notSaved} in a moment.`;
      case "cli_missing":
      case "not_logged_in":
        return error.learnerMessage;
      default:
        return `Grading failed. ${notSaved}.`;
    }
  }
  if (error instanceof GenerationValidationError) return `Grading failed. ${notSaved}.`;
  return null;
}

/** The chunks an item cites, with their sources, for the grader's context. */
async function loadAnchorContext(db: Db, item: QuizItem) {
  const chunkIds = [...new Set(item.anchors.map((a) => a.chunk_id))];
  const chunkRows = chunkIds.length
    ? await db
        .select({
          id: sourceChunks.id,
          sourceId: sourceChunks.sourceId,
          position: sourceChunks.position,
          anchorLabel: sourceChunks.anchorLabel,
          text: sourceChunks.text,
          tokenCount: sourceChunks.tokenCount,
        })
        .from(sourceChunks)
        .where(inArray(sourceChunks.id, chunkIds))
    : [];
  const sourceRows = chunkRows.length
    ? await db
        .select({ id: sources.id, type: sources.type, title: sources.title, url: sources.url })
        .from(sources)
        .where(inArray(sources.id, [...new Set(chunkRows.map((c) => c.sourceId))]))
    : [];
  return { chunks: chunkRows, sources: sourceRows };
}

async function gradeWritten(
  deps: AttemptDeps,
  activity: Awaited<ReturnType<typeof loadActivity>>,
  text: string,
): Promise<Grade> {
  const { chunks: chunkRows, sources: sourceRows } = await loadAnchorContext(
    deps.db,
    activity.item,
  );

  try {
    const grade = await gradeWrittenAnswer(
      {
        item: activity.item,
        answer: text,
        chunks: chunkRows,
        sources: sourceRows,
        model: deps.model,
        timeoutMs: GRADING_TIMEOUT_MS,
      },
      { client: deps.client, record: dbRecorder(deps.db, activity.topicId, activity.moduleId) },
    );
    return {
      score: grade.score,
      feedback: grade.feedback,
      conceptsShown: grade.concepts_shown,
      conceptsMissed: grade.concepts_missed,
      rereadChunk: grade.reread ?? null,
      gradedBy: "model",
      misconceptionForChosen: null,
    };
  } catch (error) {
    const message = gradingFailureMessage(error);
    if (message === null) throw error;
    console.error(`[attempts] grading failed for activity ${activity.id}:`, error);
    throw new ServiceError(message, "unavailable");
  }
}

// ─── Code challenges: hidden tests plus a graded explanation ─────────────────

async function gradeCodeChallenge(
  deps: AttemptDeps,
  activity: Awaited<ReturnType<typeof loadActivity>>,
  response: { code: string; explanation: string },
): Promise<Grade> {
  const challenge = activity.item.code;
  if (!challenge) throw new ServiceError("That code challenge is missing its tests.");
  const code = parseCode(response.code);
  const minWords = getConfig().codeChallenges.explanationMinWords;
  if (countWords(response.explanation) < minWords) {
    throw new ServiceError(
      `Explain why your code works in at least ${minWords} words. Your code is kept in the editor.`,
    );
  }

  // The server's run of the hidden tests is the only one that counts.
  const tests = await runHiddenTests(challenge, code, deps.runCode ?? defaultCodeRunner);

  const context = await loadAnchorContext(deps.db, activity.item);
  let explanation: ModelGrade;
  try {
    explanation = await (deps.gradeExplanation ?? gradeCodeExplanation)(
      {
        item: activity.item,
        code,
        explanation: response.explanation,
        tests: {
          passed: tests.passed,
          total: tests.total,
          status: tests.status,
          ...(tests.firstFailure
            ? {
                firstFailure: {
                  number: tests.outcomes.findIndex((o) => !o.pass) + 1,
                  expected: tests.firstFailure.expected,
                  got: tests.firstFailure.got,
                  error: tests.firstFailure.error,
                },
              }
            : {}),
        },
        ...context,
        model: deps.model,
        timeoutMs: GRADING_TIMEOUT_MS,
      },
      { client: deps.client, record: dbRecorder(deps.db, activity.topicId, activity.moduleId) },
    );
  } catch (error) {
    const message = gradingFailureMessage(error);
    if (message === null) throw error;
    console.error(`[attempts] explanation grading failed for activity ${activity.id}:`, error);
    throw new ServiceError(message, "unavailable");
  }

  const { score, parts } = codeChallengeScore({
    passed: tests.passed,
    total: tests.total,
    explanation: explanation.score,
  });
  const testsLine = tests.couldNotFinish
    ? "Your tests could not finish (the code ran too long, used too much memory or printed too much), so they count as failed."
    : parts.allPassed
      ? `All ${tests.total} hidden tests pass.`
      : `${tests.passed} of ${tests.total} hidden tests pass.`;
  return {
    score,
    feedback: [testsLine, explanation.feedback].filter(Boolean).join(" "),
    conceptsShown: explanation.concepts_shown,
    conceptsMissed: explanation.concepts_missed,
    rereadChunk: explanation.reread ?? null,
    gradedBy: "model",
    misconceptionForChosen: null,
    code: {
      tests: {
        passed: tests.passed,
        total: tests.total,
        couldNotFinish: tests.couldNotFinish,
        ...(tests.firstFailure ? { firstFailure: tests.firstFailure } : {}),
      },
      scoreParts: parts,
    },
  };
}

async function resolveReread(
  db: Db,
  chunk: { chunkId: string; label: string } | null,
): Promise<Reread | null> {
  if (!chunk) return null;
  const [row] = await db
    .select({ sourceId: sourceChunks.sourceId, position: sourceChunks.position })
    .from(sourceChunks)
    .where(eq(sourceChunks.id, chunk.chunkId));
  return row
    ? { chunkId: chunk.chunkId, sourceId: row.sourceId, position: row.position, label: chunk.label }
    : null;
}

// ─── Submit ──────────────────────────────────────────────────────────────────

/**
 * Answers a PRACTICE question (the initial quiz or a practice set). Refuses assessment items,
 * which only `answerAssessmentItem` may grade, and refuses locked modules.
 */
export async function submitAttempt(
  activityId: string,
  rawResponse: unknown,
  deps: AttemptDeps = defaultDeps(),
): Promise<AttemptResult> {
  if (!z.uuid().safeParse(activityId).success) {
    throw new ServiceError("That question does not exist.", "not_found");
  }
  const activity = await loadActivity(deps.db, activityId);
  if (activity.mode === "assessment") {
    throw new ServiceError(
      "Assessment questions are answered from the assessment page.",
      "conflict",
    );
  }
  await requireModuleUnlocked(activity.moduleId, deps.db);
  await requireLessonsRead(activity.moduleId, deps.db);
  return gradeAndStoreAttempt(activityId, rawResponse, deps);
}

/**
 * Grades and saves one answer, then updates concept mastery for every concept the item covers.
 * No gate checks: callers (`submitAttempt`, `answerAssessmentItem`) enforce them first.
 * With `applyMastery: false` (assessment answers) the attempt is stored but concept mastery is
 * left alone: `submitAssessment` applies it at hand-in, so no grade can be read from mastery
 * while the assessment is in progress.
 * Throws ServiceError for anything the learner should see (bad input, grading unavailable).
 */
export async function gradeAndStoreAttempt(
  activityId: string,
  rawResponse: unknown,
  deps: AttemptDeps = defaultDeps(),
  options: {
    applyMastery?: boolean;
    /** Runs inside the insert transaction before the attempt row is written; may throw to abort. */
    guard?: (tx: Parameters<Parameters<Db["transaction"]>[0]>[0]) => Promise<void>;
    /**
     * Runs inside the same transaction after the attempt row and the mastery update are written,
     * so anything it writes commits or rolls back with them. Review answers use it to move the
     * schedule and link the review item. May throw to abort the whole answer.
     */
    afterInsert?: (
      tx: Parameters<Parameters<Db["transaction"]>[0]>[0],
      row: typeof attempts.$inferSelect,
      context: { conceptIds: string[]; score: number; now: Date },
    ) => Promise<void>;
  } = {},
): Promise<AttemptResult> {
  if (!z.uuid().safeParse(activityId).success) {
    throw new ServiceError("That question does not exist.", "not_found");
  }
  const response = attemptResponseSchema.parse(rawResponse);
  const activity = await loadActivity(deps.db, activityId);
  const { item } = activity;
  const conceptIds = await conceptIdsFor(deps.db, activityId);

  let grade: Grade;
  if (item.kind === "multiple_choice") {
    if (!("optionIndex" in response)) throw new ServiceError("Pick one of the options.");
    grade = await gradeMultipleChoice(deps.db, item, conceptIds, response.optionIndex);
  } else if (item.kind === "multi_select") {
    if (!("optionIndexes" in response)) {
      throw new ServiceError("Select every option that applies.");
    }
    grade = await gradeMultiSelect(deps.db, item, conceptIds, response.optionIndexes);
  } else if (item.kind === "code_challenge") {
    if (!("code" in response)) throw new ServiceError("Write your code and an explanation.");
    grade = await gradeCodeChallenge(deps, activity, response);
  } else if (item.kind === "predict_output") {
    if (!("output" in response)) {
      throw new ServiceError("Type what the program prints, one line per printed line.");
    }
    grade = gradePredictOutput(item, response.output);
  } else {
    if (!("text" in response)) throw new ServiceError("Write your answer in the text box.");
    grade = await gradeWritten(deps, activity, response.text);
  }

  const now = (deps.clock ?? (() => new Date()))();
  const { score, rereadChunk, ...rest } = grade;
  const stored: StoredFeedback = { ...rest, reread: await resolveReread(deps.db, rereadChunk) };

  const row = await deps.db.transaction(async (tx) => {
    await options.guard?.(tx);
    const [inserted] = await tx
      .insert(attempts)
      .values({
        activityId,
        response: response as Record<string, unknown>,
        score,
        feedback: stored as unknown as Record<string, unknown>,
        createdAt: now,
      })
      .returning();
    if (!inserted) throw new Error("Insert into attempts returned no row.");
    if (options.applyMastery !== false) await applyAttemptToMastery(tx, conceptIds, score, now);
    await options.afterInsert?.(tx, inserted, { conceptIds, score, now });
    return inserted;
  });
  return toAttemptResult(row, item);
}
