// RunnerPool: one warm sandbox child per language, a FIFO queue per language, a hard deadline per
// request (the child is killed and replaced), recycling, and an orderly shutdown.
import { spawn, execFile } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { jsonDeepEqual, normalizeLines, normalizeStdout } from "./compare.ts";
import { DEFAULT_LIMITS, NUMBER_TOLERANCE } from "./defaults.ts";
import { childArgs, CHILD_ENTRY } from "./spawn.ts";
import {
  MAX_LINE_BYTES,
  MAX_REQUEST_BYTES,
  type CaseResult,
  type ChildRequest,
  type ChildResponse,
  type Language,
  type Limits,
  type RunInput,
  type RunResult,
  type RunStatus,
} from "./protocol.ts";

export type RunnerPoolOptions = {
  /** Recycle a child after this many runs. Default 200. */
  maxRunsPerChild?: number;
  /** Largest number of waiting requests per language. Default 64. */
  maxQueued?: number;
  /** Most test cases in one request. Default 50. */
  maxCases?: number;
  /** Time allowed for a child to start (Python loads about 10 MB of WebAssembly). Default 30 s. */
  bootTimeoutMs?: number;
  /** Extra time on top of the request budget before the child is killed. Default 500 ms. */
  killGraceMs?: number;
  /** Resident memory at which a running child is killed, per language, in MB. */
  rssLimitMb?: Partial<Record<Language, number>>;
  /** Override the child entry file (for bundlers that move source files). */
  childEntry?: string;
  /**
   * The runner package folder. Needed when a bundler (Next.js) moves this file, so
   * `import.meta.url` no longer points into the package. The entry defaults to `src/child.ts` in it.
   */
  packageDir?: string;
};

/** The queue is full: callers should tell the learner to try again, not treat it as a crash. */
export class RunnerBusyError extends Error {
  constructor() {
    super("The code runner is busy. Try again in a moment.");
    this.name = "RunnerBusyError";
  }
}

/** TypeScript type stripping must announce itself within this long, or the child is killed. */
const COMPILE_DEADLINE_MS = 1500;
type ChildDone = Extract<ChildResponse, { status: RunStatus }>;

const DEFAULT_RSS_MB: Record<Language, number> = { javascript: 600, typescript: 600, python: 900 };
const WATCHDOG_MS = 200;

type Job = {
  input: RunInput;
  limits: Limits;
  resolve: (result: RunResult) => void;
  reject: (error: Error) => void;
};

type Slot = {
  language: Language;
  queue: Job[];
  draining: boolean;
  child?: ChildProcess;
  ready?: Promise<boolean>;
  runs: number;
  /** Set by the active run so child events can resolve it. */
  active?: {
    id: number;
    settle: (
      response: ChildDone | { crashed: string } | { killed: RunStatus; message?: string },
    ) => void;
    /** The child finished its slow preparation step (TypeScript). */
    compiled: () => void;
  };
  stdoutBuffer: string;
};

export class RunnerPool {
  private readonly slots = new Map<Language, Slot>();
  private readonly options: Required<
    Omit<RunnerPoolOptions, "rssLimitMb" | "childEntry" | "packageDir">
  > &
    Pick<RunnerPoolOptions, "rssLimitMb" | "childEntry" | "packageDir">;
  private scratchDir: string | undefined;
  private nextId = 1;
  private closed = false;

  constructor(options: RunnerPoolOptions = {}) {
    this.options = {
      maxRunsPerChild: options.maxRunsPerChild ?? 200,
      maxQueued: options.maxQueued ?? 64,
      maxCases: options.maxCases ?? 50,
      bootTimeoutMs: options.bootTimeoutMs ?? 30_000,
      killGraceMs: options.killGraceMs ?? 500,
      rssLimitMb: options.rssLimitMb,
      childEntry:
        options.childEntry ??
        (options.packageDir ? path.join(options.packageDir, "src", "child.ts") : undefined),
      packageDir: options.packageDir,
    };
    livePools.add(this);
    installExitHook();
  }

  /** Start the child for a language ahead of the first request. */
  async warm(language: Language): Promise<void> {
    await this.ensureChild(this.slot(language));
  }

  run(input: RunInput): Promise<RunResult> {
    if (this.closed) return Promise.reject(new Error("The runner pool is shut down"));
    const limits: Limits = { ...DEFAULT_LIMITS, ...input.limits };
    const refusal = this.refuse(input, limits);
    if (refusal) return Promise.resolve(failed("error", input, refusal));
    const slot = this.slot(input.language);
    if (slot.queue.length >= this.options.maxQueued) {
      return Promise.reject(new RunnerBusyError());
    }
    return new Promise<RunResult>((resolve, reject) => {
      slot.queue.push({ input, limits, resolve, reject });
      void this.drain(slot);
    });
  }

  /** Kill every child, fail waiting requests and remove the scratch directory. */
  async shutdown(): Promise<void> {
    this.closed = true;
    livePools.delete(this);
    for (const slot of this.slots.values()) {
      for (const job of slot.queue.splice(0)) job.reject(new Error("The runner pool is shut down"));
      slot.active?.settle({ crashed: "The runner pool is shut down" });
      await this.killChild(slot);
    }
    if (this.scratchDir) rmSync(this.scratchDir, { recursive: true, force: true });
    this.scratchDir = undefined;
  }

  /** Synchronous kill for process exit handlers. */
  killAllNow(): void {
    for (const slot of this.slots.values()) slot.child?.kill("SIGKILL");
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  private slot(language: Language): Slot {
    let slot = this.slots.get(language);
    if (!slot) {
      slot = { language, queue: [], draining: false, runs: 0, stdoutBuffer: "" };
      this.slots.set(language, slot);
    }
    return slot;
  }

  private refuse(input: RunInput, limits: Limits): string | undefined {
    if (Buffer.byteLength(input.code) > limits.codeBytes) {
      return `The code is longer than ${limits.codeBytes} bytes`;
    }
    if (input.cases.length === 0) return "No test cases were given";
    if (input.cases.length > this.options.maxCases) return "Too many test cases";
    if (input.mode === "function" && !input.entry) return "The entry function name is missing";
    return undefined;
  }

  private async drain(slot: Slot): Promise<void> {
    if (slot.draining) return;
    slot.draining = true;
    try {
      for (let job = slot.queue.shift(); job; job = slot.queue.shift()) {
        try {
          job.resolve(await this.execute(slot, job));
        } catch (error) {
          job.reject(error instanceof Error ? error : new Error(String(error)));
        }
      }
    } finally {
      slot.draining = false;
    }
  }

  private rssLimitKb(language: Language): number {
    return (this.options.rssLimitMb?.[language] ?? DEFAULT_RSS_MB[language]) * 1024;
  }

  private async execute(slot: Slot, job: Job): Promise<RunResult> {
    const { input, limits } = job;
    if (!(await this.ensureChild(slot)) || !slot.child) {
      return failed("error", input, "The code runner could not start");
    }
    // A child already over its memory limit (left bloated by an earlier request) is replaced
    // BEFORE this request runs, so the guest is only ever blamed for memory it used itself.
    const before = await residentKb(slot.child.pid);
    if (before !== undefined && before > this.rssLimitKb(slot.language)) {
      await this.killChild(slot);
      if (!(await this.ensureChild(slot)) || !slot.child) {
        return failed("error", input, "The code runner could not start");
      }
    }
    // The child may have exited (for example after an engine abort) while its memory was read.
    if (!slot.child) await this.ensureChild(slot);
    const child = slot.child;
    if (!child) return failed("error", input, "The code runner could not start");

    const request: ChildRequest = {
      id: this.nextId++,
      mode: input.mode,
      entry: input.entry,
      code: input.code,
      cases: input.cases.map(({ index, args, calls }) => ({ index, args, calls })),
      limits,
    };
    const line = `${JSON.stringify(request)}\n`;
    if (Buffer.byteLength(line) > MAX_REQUEST_BYTES) {
      return failed("error", input, "The test data is too large");
    }

    // One request may not outlive its budget: every case's own limit, capped by the submission
    // limit, plus a small grace. (A C-level stall inside Python ignores the in-guest deadlines.)
    const budgetMs = Math.min(limits.totalMs, input.cases.length * limits.caseMs);
    const started = Date.now();
    type Outcome = ChildDone | { crashed: string } | { killed: RunStatus; message?: string };
    const outcome = await new Promise<Outcome>((resolve) => {
      let done = false;
      const settle = (value: Outcome) => {
        if (done) return;
        done = true;
        clearTimeout(deadline);
        clearTimeout(compileTimer);
        clearInterval(watchdog);
        slot.active = undefined;
        resolve(value);
      };
      // `let` so `settle` can clear them even if the executor throws before they are assigned.
      let deadline: NodeJS.Timeout | undefined;
      let compileTimer: NodeJS.Timeout | undefined;
      let watchdog: NodeJS.Timeout | undefined;
      try {
        deadline = setTimeout(
          () => settle({ killed: "timeout" }),
          budgetMs + this.options.killGraceMs,
        );
        // TypeScript type stripping is synchronous and can take seconds on hostile input.
        compileTimer = setTimeout(
          () => settle({ killed: "timeout", message: "TypeScript took too long to compile" }),
          COMPILE_DEADLINE_MS,
        );
        if (slot.language !== "typescript") clearTimeout(compileTimer);
        slot.active = {
          id: request.id,
          settle,
          compiled: () => clearTimeout(compileTimer),
        };
        const rssLimit = this.rssLimitKb(slot.language);
        watchdog = setInterval(() => {
          void residentKb(child.pid).then((kb) => {
            if (kb !== undefined && kb > rssLimit) settle({ killed: "memory" });
          });
        }, WATCHDOG_MS);
        child.stdin?.write(line, (error) => {
          if (error) settle({ crashed: "The code runner stopped unexpectedly" });
        });
      } catch {
        // Whatever threw, every timer must be cleared and the request must end.
        settle({ crashed: "The code runner failed on this request" });
      }
    });
    const durationMs = Date.now() - started;
    slot.runs += 1;

    if ("killed" in outcome) {
      await this.killChild(slot);
      this.warmLater(slot);
      const message =
        outcome.message ??
        (outcome.killed === "memory" ? "Ran out of memory" : "Stopped: it ran too long");
      return { ...failed(outcome.killed, input, message), durationMs };
    }
    if ("crashed" in outcome) {
      await this.killChild(slot);
      this.warmLater(slot);
      return { ...failed("error", input, outcome.crashed), durationMs };
    }
    if (!("id" in outcome) || !("status" in outcome)) {
      await this.killChild(slot);
      this.warmLater(slot);
      return failed("error", input, "The code runner sent an unexpected message");
    }

    // A burst that finished before the watchdog's next look still left its memory behind: count
    // it against this request (the child was under its limit when the request began).
    const after = await residentKb(child.pid);
    const bloated = after !== undefined && after > this.rssLimitKb(slot.language);
    if (bloated) {
      await this.killChild(slot);
      this.warmLater(slot);
      return { ...failed("memory", input, "Ran out of memory"), durationMs };
    }

    const result = buildResult(input, outcome, durationMs);
    const dirty =
      (outcome.status !== "ok" && outcome.status !== "error") || outcome.retire === true;
    // Python's interpreter state cannot be reset in place (learner code may have patched modules
    // or harness objects), so the child is replaced after every request; it boots in the
    // background while the learner reads the result.
    const recycle = slot.language === "python";
    if (dirty || recycle || slot.runs >= this.options.maxRunsPerChild) {
      await this.killChild(slot);
      this.warmLater(slot);
    }
    return result;
  }

  private warmLater(slot: Slot): void {
    if (this.closed || slot.queue.length > 0) return;
    void this.ensureChild(slot).catch(() => undefined);
  }

  /** Start the child if needed. Resolves false when it could not boot. */
  private ensureChild(slot: Slot): Promise<boolean> {
    if (slot.child && slot.ready) return slot.ready;
    if (this.closed) return Promise.resolve(false);
    this.scratchDir ??= mkdtempSync(path.join(tmpdir(), "loopwise-runner-"));
    // Empty environment: nothing from the parent (no .env values, no PATH, no HOME) reaches the guest.
    const child = spawn(
      process.execPath,
      childArgs(slot.language, this.options.childEntry ?? CHILD_ENTRY, this.options.packageDir),
      {
        // Cast: Next.js augments ProcessEnv with NODE_ENV, which an empty env does not have.
        env: {} as NodeJS.ProcessEnv,
        cwd: this.scratchDir,
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      },
    );
    slot.child = child;
    slot.runs = 0;
    slot.stdoutBuffer = "";

    slot.ready = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve(false);
      }, this.options.bootTimeoutMs);
      const onData = (chunk: string) => {
        slot.stdoutBuffer += chunk;
        if (Buffer.byteLength(slot.stdoutBuffer) > MAX_LINE_BYTES) {
          child.kill("SIGKILL");
          return;
        }
        let newline = slot.stdoutBuffer.indexOf("\n");
        while (newline !== -1) {
          const text = slot.stdoutBuffer.slice(0, newline);
          slot.stdoutBuffer = slot.stdoutBuffer.slice(newline + 1);
          newline = slot.stdoutBuffer.indexOf("\n");
          let message: ChildResponse;
          try {
            message = JSON.parse(text) as ChildResponse;
          } catch {
            child.kill("SIGKILL");
            return;
          }
          if ("ready" in message) {
            clearTimeout(timer);
            resolve(true);
          } else if (slot.active && message.id === slot.active.id) {
            if ("phase" in message) slot.active.compiled();
            else slot.active.settle(message);
          }
        }
      };
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", onData);
      child.on("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
      child.on("exit", () => {
        clearTimeout(timer);
        resolve(false);
        slot.active?.settle({ crashed: "The code runner stopped unexpectedly" });
        if (slot.child === child) {
          slot.child = undefined;
          slot.ready = undefined;
        }
      });
    });
    return slot.ready.then((ok) => {
      if (!ok && slot.child === child) {
        child.kill("SIGKILL");
        slot.child = undefined;
        slot.ready = undefined;
      }
      return ok;
    });
  }

  private async killChild(slot: Slot): Promise<void> {
    const child = slot.child;
    slot.child = undefined;
    slot.ready = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.kill("SIGKILL");
    });
  }
}

// ─── Result building (parent side: expected values never entered the sandbox) ──

function failed(status: RunStatus, input: RunInput, message: string): RunResult {
  return {
    status,
    results: input.cases.map((c) => ({
      index: c.index,
      visible: c.visible,
      pass: false,
      error: message,
    })),
    stdout: "",
    durationMs: 0,
    error: message,
  };
}

function buildResult(input: RunInput, response: ChildDone, durationMs: number): RunResult {
  const reveal = input.reveal ?? "visible";
  const stdoutLines = normalizeStdout(response.stdout ?? "");
  const results: CaseResult[] = [];
  let revealedFailure = false;

  for (const test of input.cases) {
    const out = response.cases.find((c) => c.index === test.index);
    let pass = false;
    let got: unknown;
    let error: string | undefined = out?.error ?? undefined;
    if (!error && input.mode === "stdout") {
      got = stdoutLines;
      pass =
        Array.isArray(test.expected) &&
        jsonDeepEqual(stdoutLines, normalizeLines((test.expected as unknown[]).map(String)));
    } else if (!error && out?.json !== undefined) {
      try {
        got = JSON.parse(out.json);
        pass = jsonDeepEqual(got, test.expected, NUMBER_TOLERANCE);
      } catch {
        error = "The result could not be read";
      }
    } else if (!error) {
      error = "No result";
    }

    const result: CaseResult = { index: test.index, visible: test.visible, pass };
    if (error) result.error = error;
    const showVisible = reveal !== "none" && test.visible;
    const showFirstFailure =
      reveal === "first_failure" && !test.visible && !pass && !revealedFailure;
    if (showVisible || showFirstFailure) {
      result.expected = test.expected;
      if (!error) result.got = got;
      if (showFirstFailure) revealedFailure = true;
    }
    results.push(result);
  }

  const status = response.status;
  return {
    status,
    results,
    stdout: response.stdout ?? "",
    durationMs,
    ...(response.error ? { error: response.error } : {}),
  };
}

/** Resident set size of a child in KB, or undefined when it cannot be read. */
function residentKb(pid: number | undefined): Promise<number | undefined> {
  if (!pid) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    execFile("ps", ["-o", "rss=", "-p", String(pid)], { timeout: 1000 }, (error, stdout) => {
      const kb = Number.parseInt(stdout.trim(), 10);
      resolve(error || Number.isNaN(kb) ? undefined : kb);
    });
  });
}

// ─── Process exit: never leave children behind ─────────────────────────────────

const livePools = new Set<RunnerPool>();
let exitHookInstalled = false;
function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.on("exit", () => {
    for (const pool of livePools) pool.killAllNow();
  });
}
