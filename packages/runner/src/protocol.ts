// Shared types and limits for the sandbox runner. Every runner file imports siblings with a ".ts"
// extension: the child runs under Node type stripping, and Turbopack (the web app bundles the
// parent side) cannot map ".js" specifiers to ".ts" sources.

export type Language = "javascript" | "typescript" | "python";
export const LANGUAGES: readonly Language[] = ["javascript", "typescript", "python"];

/** The harness mode: call `entry` for each case, or compare what the program prints. */
export type Mode = "function" | "stdout";

/** One example or hidden test. `expected` is compared in the PARENT, never sent to the sandbox. */
export type RunCase = {
  /** Position in the caller's list; echoed back so results can be matched. */
  index: number;
  /** Visible examples may reveal expected and got; hidden tests only per `reveal`. */
  visible: boolean;
  name?: string;
  /** function mode: arguments for `entry`. */
  args?: unknown[];
  /** function mode: when present, `entry(...args)` must return a function; each element is one call. */
  calls?: unknown[][];
  /** JSON value (function mode) or an array of lines (stdout mode). */
  expected: unknown;
};

/** Which failing/visible details the pool may return. Hidden answers stay inside the parent. */
export type Reveal = "visible" | "first_failure" | "none";

export type RunInput = {
  language: Language;
  mode: Mode;
  /** Required in function mode: the function the learner (or reference solution) defines. */
  entry?: string;
  code: string;
  cases: RunCase[];
  /** Default "visible": expected and got for visible cases only. "first_failure" also adds the first failing hidden case. */
  reveal?: Reveal;
  limits?: Partial<Limits>;
};

export type CaseResult = {
  index: number;
  visible: boolean;
  pass: boolean;
  expected?: unknown;
  got?: unknown;
  /** One line, no host paths. */
  error?: string;
};

export type RunStatus = "ok" | "error" | "timeout" | "memory" | "too_much_output";

export type RunResult = {
  status: RunStatus;
  results: CaseResult[];
  stdout: string;
  durationMs: number;
  /** Set when status is not "ok" (or the code failed to load): one line. */
  error?: string;
};

export type Limits = {
  /** CPU budget for one test case (JavaScript: enforced in the VM; Python: trace hook plus the total). */
  caseMs: number;
  /** Wall budget for the whole request. The child is killed when it runs out. */
  totalMs: number;
  /** QuickJS heap limit. Python is bounded by the RSS watchdog instead. */
  memoryBytes: number;
  /** Captured stdout, in bytes. */
  outputBytes: number;
  /** Learner code, in UTF-8 bytes. */
  codeBytes: number;
  /** One test result as JSON, in characters. */
  resultChars: number;
};

/** Parent to child: one request per line. */
export type ChildRequest = {
  id: number;
  mode: Mode;
  entry?: string;
  code: string;
  /** Inputs only. Expected values never enter the sandbox. */
  cases: { index: number; args?: unknown[]; calls?: unknown[][] }[];
  limits: Limits;
};

export type ChildCaseOutput = {
  index: number;
  /** The JSON text of the case's return value (function mode); undefined when it errored. */
  json?: string;
  error?: string;
};

/** Child to parent: `{ready: true}` once booted, then one response per request. */
export type ChildResponse =
  | { ready: true }
  /** TypeScript type stripping finished for request `id`; the pool's compile deadline stops. */
  | { id: number; phase: "compiled" }
  | {
      id: number;
      status: RunStatus;
      cases: ChildCaseOutput[];
      stdout: string;
      error?: string;
      /**
       * The engine can serve no further request (a WebAssembly abort). The pool replaces the child
       * after this answer, so the next request never meets a child that is about to exit.
       */
      retire?: true;
    };

/** Hard cap on one NDJSON line in either direction. */
export const MAX_LINE_BYTES = 1024 * 1024;
export const MAX_REQUEST_BYTES = 256 * 1024;
