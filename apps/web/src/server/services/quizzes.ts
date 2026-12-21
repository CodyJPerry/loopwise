// Service layer: quizzes.
// The ONLY read path the quiz UI uses before an attempt exists. Stored quiz items hold the answer,
// rubric and which option is correct; toLearnerView builds the learner copy from an allow-list,
// so a new secret field added to the schema later stays hidden by default.
import type { CodeChallenge, PredictOutput, QuizItem } from "contracts";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, type Db } from "@/server/db/client";
import {
  activities,
  attempts,
  concepts,
  learningPaths,
  moduleConcepts,
  pathModules,
} from "@/server/db/schema";
import { initialPracticeActivities } from "@/server/db/scopes";
import { ServiceError } from "@/server/errors";
import { toAttemptResult, type AttemptResult } from "./attempts";
import { requireLessonsRead } from "./lessons";
import { requireModuleUnlocked } from "./module-progress";

export type LearnerItemView = {
  kind: QuizItem["kind"];
  prompt: string;
  /** Concept slugs the item tests. */
  concepts: string[];
  /** Option texts only, for multiple choice. Answer with the option's index. */
  options?: { index: number; text: string }[];
  difficulty?: number;
  beyondSource: boolean;
  /** code_challenge only: what the workspace needs. Never the solution or the hidden tests. */
  code?: LearnerCodeView;
  /** predict_output only: the program and how many lines it prints. Never expected_output. */
  predict?: LearnerPredictView;
};

export type LearnerPredictView = {
  language: PredictOutput["language"];
  program: string;
  /** How many lines the program prints ("prints 3 lines"); the lines themselves stay private. */
  lineCount: number;
};

/** Allow-list copy of a predict_output item's program: drops `expected_output`. */
export function toLearnerPredict(predict: PredictOutput): LearnerPredictView {
  return {
    language: predict.language,
    program: predict.program,
    lineCount: predict.expected_output.length,
  };
}

/** A visible example as the learner sees it (examples are meant to be seen and run). */
export type LearnerCodeExample = {
  name: string;
  args: unknown[];
  calls?: unknown[][];
  expected: unknown;
  explain?: string;
};

export type LearnerCodeView = {
  language: CodeChallenge["language"];
  task: CodeChallenge["task"];
  mode: CodeChallenge["mode"];
  entry: string;
  starter: string;
  examples: LearnerCodeExample[];
  /** How many hidden tests a submission runs ("hidden test 3 of 5"); their names stay private. */
  hiddenTestCount: number;
};

/** Allow-list copy of a challenge: drops `solution`, the hidden `tests` and their names. */
export function toLearnerCode(code: CodeChallenge): LearnerCodeView {
  return {
    language: code.language,
    task: code.task,
    mode: code.mode,
    entry: code.entry,
    starter: code.starter,
    examples: code.examples.map((e) => ({
      name: e.name,
      args: e.args,
      ...(e.calls ? { calls: e.calls } : {}),
      expected: e.expected,
      ...(e.explain ? { explain: e.explain } : {}),
    })),
    hiddenTestCount: code.tests.length,
  };
}

/**
 * Strips answer, rubric, anchors, options[].correct and options[].misconception, for code
 * challenges the reference solution and hidden tests, and for predict_output the expected output.
 */
export function toLearnerView(item: QuizItem): LearnerItemView {
  return {
    kind: item.kind,
    prompt: item.prompt,
    concepts: [...item.concepts],
    ...(item.options ? { options: item.options.map((o, index) => ({ index, text: o.text })) } : {}),
    ...(item.difficulty !== undefined ? { difficulty: item.difficulty } : {}),
    beyondSource: item.beyond_source ?? false,
    ...(item.kind === "code_challenge" && item.code ? { code: toLearnerCode(item.code) } : {}),
    ...(item.kind === "predict_output" && item.predict
      ? { predict: toLearnerPredict(item.predict) }
      : {}),
  };
}

export type LearnerItem = LearnerItemView & {
  activityId: string;
  position: number;
  conceptNames: { slug: string; name: string }[];
  /** This item's attempts so far, oldest first, each with its full result and reveal. */
  attempts: AttemptResult[];
};

export type ModuleQuiz = {
  module: {
    id: string;
    topicId: string;
    position: number;
    title: string;
    goal: string;
    quizStatus: (typeof pathModules.$inferSelect)["quizStatus"];
    quizError: string | null;
  };
  items: LearnerItem[];
};

export async function getModuleQuiz(moduleId: string, db: Db = defaultDb): Promise<ModuleQuiz> {
  if (!z.uuid().safeParse(moduleId).success)
    throw new ServiceError("That module does not exist.", "not_found");
  const [mod] = await db
    .select({
      id: pathModules.id,
      topicId: learningPaths.topicId,
      position: pathModules.position,
      title: pathModules.title,
      goal: pathModules.goal,
      quizStatus: pathModules.quizStatus,
      quizError: pathModules.quizError,
    })
    .from(pathModules)
    .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
    .where(eq(pathModules.id, moduleId));
  if (!mod) throw new ServiceError("That module does not exist.", "not_found");
  await requireModuleUnlocked(moduleId, db);
  await requireLessonsRead(moduleId, db);

  // The initial practice quiz only: never practice-set or assessment items.
  const items = await loadLearnerItems(db, moduleId, initialPracticeActivities());
  return { module: mod, items };
}

/**
 * Learner views (toLearnerView) plus each item's attempts for one activity container of a module.
 * `container` must select a single container (see server/db/scopes.ts). Shared by the initial
 * quiz and practice sets so both read paths strip secrets the same way.
 */
export async function loadLearnerItems(
  db: Db,
  moduleId: string,
  container: SQL,
): Promise<LearnerItem[]> {
  const [itemRows, conceptRows] = await Promise.all([
    db
      .select()
      .from(activities)
      .where(and(eq(activities.moduleId, moduleId), container))
      .orderBy(asc(activities.position)),
    db
      .select({ slug: concepts.slug, name: concepts.name })
      .from(moduleConcepts)
      .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
      .where(eq(moduleConcepts.moduleId, moduleId)),
  ]);
  const attemptRows = itemRows.length
    ? await db
        .select()
        .from(attempts)
        .where(
          inArray(
            attempts.activityId,
            itemRows.map((i) => i.id),
          ),
        )
        .orderBy(asc(attempts.createdAt))
    : [];
  const nameBySlug = new Map(conceptRows.map((c) => [c.slug, c.name]));

  return itemRows.map((row) => {
    const item = row.payload as unknown as QuizItem;
    const view = toLearnerView(item);
    return {
      ...view,
      activityId: row.id,
      position: row.position,
      conceptNames: view.concepts.map((slug) => ({ slug, name: nameBySlug.get(slug) ?? slug })),
      attempts: attemptRows
        .filter((a) => a.activityId === row.id)
        .map((a) => toAttemptResult(a, item)),
    };
  });
}
