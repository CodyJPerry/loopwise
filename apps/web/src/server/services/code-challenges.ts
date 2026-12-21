// Service layer: code challenges.
// Run (examples) and Check (hidden tests, practice only) never store anything. Submission grading
// lives in attempts.ts and uses `runHiddenTests` from here. All code runs in the sandbox pool
// (packages/runner); expected values are compared in this process, not in the sandbox.
import { CODE_LIMITS, type CodeChallenge, type QuizItem } from "contracts";
import { eq } from "drizzle-orm";
import {
  challengeRunInput,
  RunnerBusyError,
  type RunInput,
  type RunResult,
  type RunStatus,
} from "runner";
import { z } from "zod";
import { db as defaultDb, type Db } from "@/server/db/client";
import { activities, assessments, learningPaths, pathModules } from "@/server/db/schema";
import { getCodePool } from "@/server/code/pool";
import { ServiceError } from "@/server/errors";
import { requireLessonsRead } from "./lessons";
import { requireModuleUnlocked } from "./module-progress";

/** Runs a request in the sandbox; tests inject a fake. */
export type CodeRunner = (input: RunInput) => Promise<RunResult>;
export const defaultCodeRunner: CodeRunner = (input) => getCodePool().run(input);

export type CodeDeps = { db: Db; runCode: CodeRunner };
const defaultDeps = (): CodeDeps => ({ db: defaultDb, runCode: defaultCodeRunner });

// ─── Input ───────────────────────────────────────────────────────────────────

export const codeSchema = z
  .string()
  .refine((s) => s.trim() !== "", "Write some code first.")
  .refine(
    (s) => Buffer.byteLength(s) <= CODE_LIMITS.codeBytes,
    `Keep your code under ${CODE_LIMITS.codeBytes / 1024} KB.`,
  );

export function parseCode(code: unknown): string {
  const parsed = codeSchema.safeParse(code);
  if (!parsed.success)
    throw new ServiceError(parsed.error.issues[0]?.message ?? "Write some code.");
  return parsed.data;
}

// ─── Loading and gates ───────────────────────────────────────────────────────

export type CodeActivity = {
  id: string;
  moduleId: string;
  topicId: string;
  mode: (typeof activities.$inferSelect)["mode"];
  assessmentId: string | null;
  item: QuizItem & { code: CodeChallenge };
};

export async function loadCodeActivity(db: Db, activityId: string): Promise<CodeActivity> {
  if (!z.uuid().safeParse(activityId).success) {
    throw new ServiceError("That question does not exist.", "not_found");
  }
  const [row] = await db
    .select({
      id: activities.id,
      payload: activities.payload,
      moduleId: activities.moduleId,
      mode: activities.mode,
      assessmentId: activities.assessmentId,
      topicId: learningPaths.topicId,
    })
    .from(activities)
    .innerJoin(pathModules, eq(pathModules.id, activities.moduleId))
    .innerJoin(learningPaths, eq(learningPaths.id, pathModules.pathId))
    .where(eq(activities.id, activityId));
  if (!row) throw new ServiceError("That question does not exist.", "not_found");
  const item = row.payload as unknown as QuizItem;
  if (item.kind !== "code_challenge" || !item.code) {
    throw new ServiceError("That question is not a code challenge.");
  }
  return { ...row, item: item as CodeActivity["item"] };
}

/** Run is allowed in practice (module unlocked) and in an assessment that is still in progress. */
async function requireRunnable(db: Db, activity: CodeActivity): Promise<void> {
  if (activity.mode === "assessment") {
    const [assessment] = activity.assessmentId
      ? await db
          .select({ status: assessments.status })
          .from(assessments)
          .where(eq(assessments.id, activity.assessmentId))
      : [];
    if (assessment?.status !== "in_progress") {
      throw new ServiceError("This assessment is no longer accepting answers.", "conflict");
    }
    return;
  }
  await requireModuleUnlocked(activity.moduleId, db);
  await requireLessonsRead(activity.moduleId, db);
}

// ─── Results shown to the learner ────────────────────────────────────────────

export type ExampleOutcome = {
  index: number;
  name: string;
  pass: boolean;
  expected?: unknown;
  got?: unknown;
  error?: string;
};

export type RunExamplesResult = {
  /** "ok" unless the code could not run to the end (syntax error is reported per example). */
  status: RunStatus;
  error?: string;
  examples: ExampleOutcome[];
  /** What the program printed (a stdout challenge, or console output while the code ran). */
  stdout: string;
};

export type HiddenOutcome = { label: string; pass: boolean };

export type FirstFailure = {
  /** "hidden test 3 of 5": hidden test names are never sent to the learner. */
  label: string;
  expected?: unknown;
  got?: unknown;
  error?: string;
};

export type HiddenSummary = {
  passed: number;
  total: number;
  status: RunStatus;
  /** The sandbox stopped before every test ran (timeout, memory, output, crash, busy). */
  couldNotFinish: boolean;
  outcomes: HiddenOutcome[];
  firstFailure?: FirstFailure;
  error?: string;
};

/** Shown instead of the guest's own error text for a failing hidden test. */
export const HIDDEN_ERROR_MESSAGE =
  "Your code raised an error on this test. Run the examples to see error details.";

const hiddenLabel = (position: number, total: number) => `hidden test ${position} of ${total}`;

/** Examples only, with expected and got. Nothing is stored; mastery is unchanged. */
export async function runExamples(
  activityId: string,
  rawCode: unknown,
  deps: CodeDeps = defaultDeps(),
): Promise<RunExamplesResult> {
  const code = parseCode(rawCode);
  const activity = await loadCodeActivity(deps.db, activityId);
  await requireRunnable(deps.db, activity);
  const challenge = activity.item.code;
  const result = await safeRun(deps.runCode, challengeRunInput(challenge, code, "examples"));
  const examples = challenge.examples.map((example, index): ExampleOutcome => {
    const found = result.results.find((r) => r.index === index);
    return {
      index,
      name: example.name,
      pass: found?.pass ?? false,
      ...(found?.expected !== undefined ? { expected: found.expected } : {}),
      ...(found?.got !== undefined ? { got: found.got } : {}),
      ...(found?.error ? { error: found.error } : {}),
    };
  });
  return {
    status: result.status,
    ...(result.error ? { error: result.error } : {}),
    examples,
    stdout: result.stdout,
  };
}

/**
 * Practice only: every hidden test, pass or fail per test, with expected and got for the first
 * failing one. Refused for assessment items and for locked modules. Nothing is stored.
 */
export async function checkHidden(
  activityId: string,
  rawCode: unknown,
  deps: CodeDeps = defaultDeps(),
): Promise<HiddenSummary> {
  const code = parseCode(rawCode);
  const activity = await loadCodeActivity(deps.db, activityId);
  if (activity.mode === "assessment") {
    throw new ServiceError("Hidden tests cannot be checked during an assessment.", "conflict");
  }
  await requireModuleUnlocked(activity.moduleId, deps.db);
  await requireLessonsRead(activity.moduleId, deps.db);
  return runHiddenTests(activity.item.code, code, deps.runCode);
}

// ─── Hidden tests (also the grading path) ────────────────────────────────────

/** Runs all hidden tests. Never throws for sandbox trouble: that becomes `couldNotFinish`. */
export async function runHiddenTests(
  challenge: CodeChallenge,
  code: string,
  runCode: CodeRunner,
): Promise<HiddenSummary> {
  const total = challenge.tests.length;
  const input = challengeRunInput(challenge, code, "tests", "first_failure");
  const result = await safeRun(runCode, input);
  const stopped =
    result.status === "timeout" ||
    result.status === "memory" ||
    result.status === "too_much_output" ||
    result.crashed === true;
  const outcomes: HiddenOutcome[] = challenge.tests.map((_, position) => {
    const found = result.results.find((r) => r.index === challenge.examples.length + position);
    return { label: hiddenLabel(position + 1, total), pass: !stopped && (found?.pass ?? false) };
  });
  const passed = outcomes.filter((o) => o.pass).length;
  const firstIndex = outcomes.findIndex((o) => !o.pass);
  const firstResult =
    firstIndex >= 0
      ? result.results.find((r) => r.index === challenge.examples.length + firstIndex)
      : undefined;
  const firstFailure: FirstFailure | undefined =
    firstIndex >= 0 && !stopped
      ? {
          label: outcomes[firstIndex]!.label,
          ...(firstResult?.expected !== undefined ? { expected: firstResult.expected } : {}),
          ...(firstResult?.got !== undefined ? { got: firstResult.got } : {}),
          // Guest-written error text could carry the test's own inputs, so hidden tests get a fixed
          // message; Run shows the real error for the visible examples.
          ...(firstResult?.error ? { error: HIDDEN_ERROR_MESSAGE } : {}),
        }
      : undefined;
  return {
    passed,
    total,
    status: result.status,
    couldNotFinish: stopped,
    outcomes,
    ...(firstFailure ? { firstFailure } : {}),
    ...(result.error ? { error: result.error } : {}),
  };
}

type SafeResult = RunResult & { crashed?: boolean };

/** A sandbox crash or a busy queue is a result, not an exception: the learner's work is not lost. */
async function safeRun(runCode: CodeRunner, input: RunInput): Promise<SafeResult> {
  try {
    return await runCode(input);
  } catch (error) {
    // A full queue is not the learner's code: ask them to try again (nothing is stored).
    if (error instanceof RunnerBusyError) throw new ServiceError(error.message, "unavailable");
    console.error("[code] the sandbox failed:", error);
    return {
      status: "error",
      results: [],
      stdout: "",
      durationMs: 0,
      error: "The code runner could not finish. Try again in a moment.",
      crashed: true,
    };
  }
}

/** Words in an explanation, for the minimum-length rule. */
export function countWords(text: string): number {
  return text.trim() === "" ? 0 : text.trim().split(/\s+/u).length;
}
