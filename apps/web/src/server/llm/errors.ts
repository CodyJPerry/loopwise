// Typed failures from the model boundary. `retryable` tells the job layer whether waiting and
// trying again (pg-boss retry with backoff) can help, or whether the job should fail now.
// Kept free of "@/" imports so scripts (doctor) can load it with a relative path.

export type LlmErrorKind =
  | "cli_missing"
  | "not_logged_in"
  | "usage_limit"
  | "overloaded"
  | "timeout"
  | "api_error"
  | "invalid_output"
  | "cli_failed"
  /** The worker stopped the CLI child while shutting down; the job runs again after restart. */
  | "interrupted";

const RETRYABLE: ReadonlySet<LlmErrorKind> = new Set([
  "usage_limit",
  "overloaded",
  "timeout",
  "interrupted",
]);

/** Messages written for the learner; the raw CLI detail goes to the log, not the UI. */
const LEARNER_MESSAGES: Record<LlmErrorKind, string> = {
  cli_missing:
    "The Claude Code CLI was not found. Install it, or set CLAUDE_CLI_PATH in .env, then try again.",
  not_logged_in:
    "The Claude Code CLI is not logged in. Run `claude` in a terminal and log in, then try again.",
  usage_limit: "Claude's usage limit was reached. Generation will retry automatically later.",
  overloaded: "Claude is busy right now. Generation will retry automatically shortly.",
  timeout: "Claude took too long to answer. Generation will retry automatically.",
  api_error: "Claude returned an error. The worker log has the details.",
  invalid_output: "Claude returned output that could not be used. The worker log has the details.",
  cli_failed: "The Claude Code CLI failed unexpectedly. The worker log has the details.",
  interrupted: "The background worker restarted mid-call. Generation will retry automatically.",
};

export class LlmError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly kind: LlmErrorKind,
    /** Raw detail for logs (CLI result text, stderr, exit code). */
    readonly detail: string,
  ) {
    super(`${kind}: ${detail}`);
    this.name = "LlmError";
    this.retryable = RETRYABLE.has(kind);
  }

  get learnerMessage(): string {
    return LEARNER_MESSAGES[this.kind];
  }
}

export const isLlmError = (error: unknown): error is LlmError => error instanceof LlmError;
