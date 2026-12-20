// Generation-time verification of code challenges in the sandbox (packages/runner): every
// reference solution must pass all of its examples and hidden tests, and the starter must not
// already pass them all. Failures become retry-ready error strings that join the stage's one
// retry, exactly like the static checks.
//
// The worker owns ONE RunnerPool for this, started lazily on the first challenge, and stopped by
// the worker's shutdown path (shutdownVerificationPool). The web process has its own pool for
// Run, Check and Submit; the two never share children.
import { checkCodeChallenges, type CodeChallenge, type CodeLanguage, type Quiz } from "contracts";
import { challengeRunInput, RunnerPool, type RunInput, type RunResult } from "runner";
import { ServiceError } from "@/server/errors";

/** The part of RunnerPool verification needs; tests can pass a fake. */
export type CodeRunner = { run(input: RunInput): Promise<RunResult> };

let pool: RunnerPool | undefined;

export function getVerificationPool(): CodeRunner {
  pool ??= new RunnerPool();
  return pool;
}

/** Kills the verification pool's children, if any were started. Safe to call more than once. */
export async function shutdownVerificationPool(): Promise<void> {
  const current = pool;
  pool = undefined;
  await current?.shutdown();
}

const MAX_VALUE_CHARS = 160;

function show(value: unknown): string {
  const text = value === undefined ? "nothing" : JSON.stringify(value);
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}...` : text;
}

/** "example 2 ('counts up')" or "hidden test 3 ('independent counters')", 1-based. */
function caseLabel(challenge: CodeChallenge, index: number): string {
  const examples = challenge.examples.length;
  const [kind, n, c] =
    index < examples
      ? ["example", index + 1, challenge.examples[index]]
      : ["hidden test", index - examples + 1, challenge.tests[index - examples]];
  return c?.name ? `${kind} ${n} ('${c.name}')` : `${kind} ${n}`;
}

/**
 * The adapter's "all" input with every case marked visible: this runs in the worker on the
 * model's own code, so expected and got may be reported for every failing case (the adapter's
 * reveal options would show only the first failing hidden test, which makes a weaker retry
 * message). Nothing here reaches a learner.
 */
function allCases(challenge: CodeChallenge, code: string): RunInput {
  const input = challengeRunInput(challenge, code, "all");
  return { ...input, cases: input.cases.map((c) => ({ ...c, visible: true })) };
}

/** Runs one sandbox request; infrastructure failures become a ServiceError naming `what` was checked. */
export async function runOrThrow(
  runner: CodeRunner,
  input: RunInput,
  what = "challenges",
): Promise<RunResult> {
  try {
    return await runner.run(input);
  } catch (error) {
    // Infrastructure (pool shut down, queue full, child failed to boot): not the model's fault,
    // so it fails the stage instead of spending the retry.
    const detail = error instanceof Error ? error.message : String(error);
    throw new ServiceError(
      `The code sandbox could not check the generated ${what} (${detail}). Try generating again.`,
      "unavailable",
    );
  }
}

function solutionErrors(label: string, challenge: CodeChallenge, result: RunResult): string[] {
  if (result.status !== "ok") {
    const why = result.error ? `: ${result.error}` : "";
    return result.status === "error"
      ? [`${label}: the reference solution does not run${why}`]
      : [`${label}: the reference solution was stopped (${result.status})${why}`];
  }
  return result.results
    .filter((r) => !r.pass)
    .map((r) => {
      const where = caseLabel(challenge, r.index);
      return r.error
        ? `${label}: the reference solution fails ${where}: ${r.error}`
        : `${label}: the reference solution fails ${where}: expected ${show(r.expected)} got ${show(r.got)}`;
    });
}

function starterErrors(label: string, result: RunResult): string[] {
  if (result.status === "error") {
    const why = result.error ? ` (${result.error})` : "";
    return [
      `${label}: the starter code does not load${why}; give a starter that runs (a placeholder body such as \`pass\` in Python or \`return null;\` in JavaScript) and fails the tests`,
    ];
  }
  if (result.status !== "ok") {
    return [
      `${label}: the starter code was stopped (${result.status}); it must run quickly and fail the tests`,
    ];
  }
  // Grading runs the hidden tests only, so a starter must fail at least one of THEM (failing just
  // an example would still hand out full test credit for submitting the starter unchanged).
  return result.results.every((r) => r.pass)
    ? [
        `${label}: the starter already passes every hidden test; it must leave the task undone (write) or contain the planted bug (fix) so that at least one hidden test fails`,
      ]
    : [];
}

/**
 * Runs each code_challenge's reference solution against every example and hidden test ("all",
 * all must pass) and its starter against the hidden tests ("tests", at least one must fail).
 * Challenges that fail the static checks (`checkCodeChallenges`, e.g. the 4 KB per case limit,
 * which only the static checks enforce) are not sent to the sandbox; their static errors already
 * reach the retry. Returns retry-ready errors; throws ServiceError only when the sandbox fails.
 */
export async function verifyCodeChallenges(
  quiz: Quiz,
  runner: CodeRunner,
  options: { topicLanguage: CodeLanguage | null },
): Promise<string[]> {
  const errors: string[] = [];
  for (const item of quiz.items) {
    if (item.kind !== "code_challenge" || !item.code) continue;
    const alone: Quiz = { ...quiz, items: [item] };
    if (checkCodeChallenges(alone, { topicLanguage: options.topicLanguage }).length > 0) continue;
    const challenge = item.code;
    const label = `item ${item.id}`;
    const solution = await runOrThrow(runner, allCases(challenge, challenge.solution));
    errors.push(...solutionErrors(label, challenge, solution));
    const starter = await runOrThrow(
      runner,
      challengeRunInput(challenge, challenge.starter, "tests"),
    );
    errors.push(...starterErrors(label, starter));
  }
  return errors;
}

/** Count of code_challenge items, for logs and stage checks. */
export const challengeCount = (quiz: Quiz) =>
  quiz.items.filter((i) => i.kind === "code_challenge").length;
