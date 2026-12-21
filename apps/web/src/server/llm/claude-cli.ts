// ClaudeCliClient: runs the locally installed, logged-in Claude Code CLI headless, so model calls
// use the user's subscription rather than an API key (docs/DECISIONS.md, 2026-12-19).
//
// Invocation (verified against `claude --help`, CLI 2.1.353):
//   claude -p --output-format json --model <m> --json-schema <schema> --system-prompt-file <f>
//          --tools "" --strict-mcp-config --setting-sources "" --no-session-persistence
//   prompt text on stdin.
// Never pass --bare: bare mode ignores the OAuth/keychain login and only accepts an API key.
// No "@/" imports so scripts/doctor.ts can load this file by relative path.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LlmError } from "./errors";
import type { LlmClient, LlmRequest, LlmResponse, LlmUsage } from "./types";

export type ClaudeCliOptions = {
  cliPath: string;
  timeoutMs: number;
};

/** Env vars that would make the CLI bill an API key instead of using the subscription login. */
const STRIPPED_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] as const;

/** How much stdout we keep at most (structured outputs are far smaller). */
const MAX_STDOUT_BYTES = 20 * 1024 * 1024;

/** The only built-in tools any call may use, and only the research call gets them. */
export const RESEARCH_TOOLS = ["WebSearch", "WebFetch"] as const;
export type CliTool = (typeof RESEARCH_TOOLS)[number];

/**
 * `tools` is the one controlled exception to `--tools ""` (docs/DECISIONS.md): the program
 * research call. `--tools` makes the tools available; `--allowedTools` lets a non-interactive run
 * use them without a permission prompt (verified against `claude --help`, CLI 2.1.354). With no
 * tools the arguments are exactly what every other call has always sent.
 */
export function buildCliArgs(
  model: string,
  schema: object,
  systemPromptFile: string,
  tools: readonly CliTool[] = [],
): string[] {
  const allowed = tools.filter((t) => (RESEARCH_TOOLS as readonly string[]).includes(t));
  const toolArgs = allowed.length
    ? ["--tools", allowed.join(","), "--allowedTools", allowed.join(",")]
    : ["--tools", ""];
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    model,
    "--json-schema",
    JSON.stringify(schema),
    "--system-prompt-file",
    systemPromptFile,
    ...toolArgs,
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--no-session-persistence",
  ];
}

/**
 * Variables the child may inherit. An allow-list (not a copy of process.env) keeps secrets such
 * as DATABASE_URL and LOOPWISE_CAPTURE_TOKEN out of the CLI process. HOME and USER are needed
 * for the macOS keychain login; CLAUDE_* carries CLI settings; TMPDIR, TERM and locale keep
 * the CLI well behaved.
 */
const ALLOWED_ENV_EXACT = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "TMPDIR",
  "TERM",
]);
const ALLOWED_ENV_PREFIXES = ["LC_", "XDG_", "CLAUDE_"];

export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const copy: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (ALLOWED_ENV_EXACT.has(key) || ALLOWED_ENV_PREFIXES.some((p) => key.startsWith(p))) {
      copy[key] = value;
    }
  }
  // Never let an API key win over the subscription login, even if it ever matched the list.
  for (const key of STRIPPED_ENV) delete copy[key];
  return copy as NodeJS.ProcessEnv;
}

// ─── stdout parsing ──────────────────────────────────────────────────────────

type CliResultJson = {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  api_error_status?: number | null;
  api_error?: string | null;
  api_error_type?: string | null;
  result?: string;
  structured_output?: unknown;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  total_cost_usd?: number;
  session_id?: string;
};

const USAGE_LIMIT_PATTERN = /usage limit|rate limit|limit reached|limit will reset|out of usage/i;
const AUTH_PATTERN =
  /not logged in|\/login|invalid api key|authentication|oauth token|unauthorized/i;
const OVERLOADED_PATTERN = /overloaded|temporarily unavailable/i;

function classifyApiError(json: CliResultJson): LlmError {
  const status = json.api_error_status ?? null;
  const text = [json.result, json.api_error, json.api_error_type].filter(Boolean).join(" | ");
  const detail = `${status ?? "no status"}: ${text || "no message"}`;
  if (json.api_error === "no_credential" || status === 401 || AUTH_PATTERN.test(text)) {
    return new LlmError("not_logged_in", detail);
  }
  if (
    status === 429 ||
    json.api_error_type === "rate_limit_error" ||
    USAGE_LIMIT_PATTERN.test(text)
  ) {
    return new LlmError("usage_limit", detail);
  }
  if (status === 529 || (status !== null && status >= 500) || OVERLOADED_PATTERN.test(text)) {
    return new LlmError("overloaded", detail);
  }
  return new LlmError("api_error", detail);
}

function toUsage(json: CliResultJson): LlmUsage {
  const u = json.usage ?? {};
  return {
    inputTokens: u.input_tokens ?? 0,
    outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  };
}

/** The structured output, falling back to the result text when it is itself JSON. */
function extractData(json: CliResultJson): unknown {
  if (json.structured_output !== undefined && json.structured_output !== null) {
    return json.structured_output;
  }
  const text = json.result?.trim();
  if (text?.startsWith("{")) {
    try {
      return JSON.parse(text);
    } catch {
      // fall through
    }
  }
  return undefined;
}

/**
 * Turns one CLI run (stdout, stderr, exit code) into a response or a typed LlmError.
 * Pure, so it is unit-tested against recorded CLI output in test/fixtures/cli.
 */
export function parseCliOutput(
  run: { stdout: string; stderr: string; exitCode: number | null },
  latencyMs: number,
): LlmResponse {
  let json: CliResultJson;
  try {
    json = JSON.parse(run.stdout) as CliResultJson;
  } catch {
    const stderr = run.stderr.trim();
    if (AUTH_PATTERN.test(stderr)) throw new LlmError("not_logged_in", stderr);
    if (USAGE_LIMIT_PATTERN.test(stderr)) throw new LlmError("usage_limit", stderr);
    throw new LlmError(
      "cli_failed",
      `exit ${run.exitCode}; stdout is not JSON; stderr: ${stderr.slice(0, 2000) || "(empty)"}`,
    );
  }

  if (json.is_error) throw classifyApiError(json);
  if (json.subtype && json.subtype !== "success") {
    throw new LlmError("invalid_output", `CLI finished with subtype ${json.subtype}`);
  }

  const data = extractData(json);
  if (data === undefined) {
    throw new LlmError(
      "invalid_output",
      `no structured_output in CLI result; result text: ${(json.result ?? "").slice(0, 500)}`,
    );
  }

  return {
    data,
    rawText: json.result ?? JSON.stringify(data),
    usage: toUsage(json),
    estCostUsd: typeof json.total_cost_usd === "number" ? json.total_cost_usd : null,
    latencyMs,
    sessionId: json.session_id ?? null,
  };
}

// ─── process runner ──────────────────────────────────────────────────────────

type RunResult = { stdout: string; stderr: string; exitCode: number | null };

// Live CLI children of this process, so a shutting-down worker can stop them instead of leaving
// them running (and spending usage) after it exits, while the next worker re-runs the same job.
const activeChildren = new Set<ChildProcess>();
const interruptedChildren = new WeakSet<ChildProcess>();
let acceptingCalls = true;

/** Grace between SIGTERM and SIGKILL, for the timeout path and for shutdown. */
const KILL_GRACE_MS = 5000;

/** Number of CLI children running right now. */
export function activeCliProcessCount(): number {
  return activeChildren.size;
}

/**
 * Stops every running CLI child (SIGTERM, then SIGKILL after `graceMs`) and refuses new calls
 * from then on. Each stopped call rejects with the retryable `interrupted` error. Resolves once
 * all children have exited, or after a further second if one ignores even SIGKILL. Returns the
 * number of children it signalled. For the worker's shutdown; the web process never calls it.
 */
export async function killActiveCliProcesses(graceMs = 2000): Promise<number> {
  acceptingCalls = false;
  const children = [...activeChildren];
  if (children.length === 0) return 0;
  const exited = children.map(
    (child) =>
      new Promise<void>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) resolve();
        else child.once("close", () => resolve());
      }),
  );
  for (const child of children) {
    interruptedChildren.add(child);
    child.kill("SIGTERM");
  }
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());
  const allExited = Promise.all(exited).then(() => true);
  if (!(await Promise.race([allExited, sleep(graceMs).then(() => false)]))) {
    for (const child of children) {
      if (activeChildren.has(child)) child.kill("SIGKILL");
    }
    await Promise.race([allExited, sleep(1000)]);
  }
  return children.length;
}

/** Test hook: accept calls again after killActiveCliProcesses. */
export function resetCliShutdownForTests(): void {
  acceptingCalls = true;
}

function runCli(
  cliPath: string,
  args: string[],
  input: string,
  cwd: string,
  timeoutMs: number,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (!acceptingCalls) {
      reject(new LlmError("interrupted", "the worker is shutting down; call not started"));
      return;
    }
    const child = spawn(cliPath, args, { cwd, env: childEnv(), stdio: ["pipe", "pipe", "pipe"] });
    activeChildren.add(child);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS).unref();
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      outBytes += chunk.length;
      if (outBytes <= MAX_STDOUT_BYTES) out.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.stdin.on("error", () => {
      // EPIPE when the CLI exits before reading stdin; the exit handler reports the real cause.
    });

    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      activeChildren.delete(child);
      if (error.code === "ENOENT") {
        reject(new LlmError("cli_missing", `${cliPath} not found on PATH`));
      } else {
        reject(new LlmError("cli_failed", error.message));
      }
    });

    child.on("close", (exitCode) => {
      clearTimeout(timer);
      activeChildren.delete(child);
      if (interruptedChildren.has(child)) {
        // Must not reach parseCliOutput: partial or empty output would look like a bad answer.
        reject(new LlmError("interrupted", "CLI stopped because the worker is shutting down"));
        return;
      }
      if (timedOut) {
        reject(new LlmError("timeout", `no answer within ${Math.round(timeoutMs / 1000)} s`));
        return;
      }
      resolve({
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        exitCode,
      });
    });

    child.stdin.end(input, "utf8");
  });
}

/** Creates an empty working directory plus a system prompt file, and removes both afterwards. */
async function withCallDir<T>(
  system: string,
  fn: (cwd: string, systemFile: string) => Promise<T>,
): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), "loopwise-claude-"));
  try {
    // The CLI runs in an empty directory so no CLAUDE.md, hooks or project settings load.
    const cwd = path.join(root, "cwd");
    await mkdir(cwd);
    const systemFile = path.join(root, "system.md");
    await writeFile(systemFile, system, "utf8");
    return await fn(cwd, systemFile);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export class ClaudeCliClient implements LlmClient {
  constructor(private readonly options: ClaudeCliOptions) {}

  async generate(request: LlmRequest): Promise<LlmResponse> {
    const timeoutMs = request.timeoutMs ?? this.options.timeoutMs;
    return withCallDir(request.system, async (cwd, systemFile) => {
      const args = buildCliArgs(request.model, request.schema, systemFile, request.tools);
      const started = Date.now();
      const run = await runCli(this.options.cliPath, args, request.prompt, cwd, timeoutMs);
      return parseCliOutput(run, Date.now() - started);
    });
  }
}
