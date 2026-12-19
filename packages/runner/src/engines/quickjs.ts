// JavaScript and TypeScript: QuickJS compiled to WebAssembly. The guest sees no host API at all.
// Its only bridge is `emit(line)`, which receives one string (console output). Values leave the
// VM as JSON text and are parsed by the parent, never as live handles.
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import type { QuickJSContext, QuickJSHandle, QuickJSWASMModule } from "quickjs-emscripten-core";
import releaseSync from "@jitl/quickjs-wasmfile-release-sync";
import { createHash } from "node:crypto";
import { transform } from "sucrase";
import type { ChildCaseOutput, ChildRequest, Language } from "../protocol.ts";
import type { Engine, EngineOutput } from "./types.ts";

// Raising this above 256 KB corrupts the WebAssembly stack (QuickJS aborts while freeing the runtime): the
// build's own stack is the real limit, so recursion depth is bounded at roughly 2000 frames.
const STACK_BYTES = 256 * 1024;
const FILE_NAME = "solution.js";
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

/**
 * Trusted guest-side harness. It runs BEFORE the learner's code so it can capture pristine
 * references. It returns runCase(fn, argsJson, callsJson) which always answers with a JSON string.
 */
const BOOTSTRAP = `(function (emit, maxChars) {
  const stringify = JSON.stringify;
  const parse = JSON.parse;
  const apply = Reflect.apply;
  const toString = String;
  const isFinite_ = Number.isFinite;
  // One console argument as text: strings as they are; objects and arrays as JSON; the rest String(x).
  const fmt = function (v) {
    if (typeof v === "string") return v;
    if (v !== null && typeof v === "object") {
      try {
        return stringify(v);
      } catch (e) {
        return toString(v);
      }
    }
    return toString(v);
  };
  const log = function () {
    let line = "";
    for (let i = 0; i < arguments.length; i++) line += (i ? " " : "") + fmt(arguments[i]);
    emit(line);
  };
  const quiet = function () {};
  // Only log, info and debug are captured; warn and error are not part of the output.
  globalThis.console = { log: log, info: log, debug: log, warn: quiet, error: quiet };
  const describe = function (e) {
    try {
      if (e && typeof e === "object" && "message" in e) return toString(e.name) + ": " + toString(e.message);
      return toString(e);
    } catch (inner) {
      return "Error";
    }
  };
  const replacer = function (key, v) {
    if (typeof v === "number" && !isFinite_(v)) throw new TypeError("returned NaN or Infinity, not a JSON value");
    return v;
  };
  const nonJson = function (v) {
    if (v === undefined) return "returned undefined, not a JSON value";
    const t = typeof v;
    if (t === "function" || t === "symbol") return "returned a " + t + ", not a JSON value";
    if (v !== null && t === "object" && typeof v.then === "function") return "Async functions are not supported here";
    return null;
  };
  return function runCase(fn, argsJson, callsJson) {
    try {
      const args = parse(argsJson);
      let value = apply(fn, undefined, args);
      let bad;
      if (callsJson !== "") {
        if (typeof value !== "function") return stringify({ e: "Expected the function to return a function" });
        const calls = parse(callsJson);
        const out = [];
        for (let i = 0; i < calls.length; i++) {
          const r = apply(value, undefined, calls[i]);
          bad = nonJson(r);
          if (bad) return stringify({ e: bad });
          out.push(r);
        }
        value = out;
      } else {
        bad = nonJson(value);
        if (bad) return stringify({ e: bad });
      }
      const text = stringify({ v: value }, replacer);
      if (text === undefined || text.length > maxChars) return stringify({ e: "The result is too large to compare" });
      return text;
    } catch (e) {
      return stringify({ e: describe(e) });
    }
  };
})`;

let modulePromise: Promise<QuickJSWASMModule> | undefined;
function loadModule(): Promise<QuickJSWASMModule> {
  modulePromise ??= newQuickJSWASMModuleFromVariant(releaseSync);
  return modulePromise;
}

/** First line, no host paths, no stack. */
function oneLine(message: string): string {
  const first = (message.split("\n")[0] ?? "").trim();
  return first.length > 200 ? `${first.slice(0, 200)}...` : first;
}

function describeVmError(ctx: QuickJSContext, errorHandle: QuickJSHandle): string {
  const dumped = ctx.dump(errorHandle) as unknown;
  if (dumped && typeof dumped === "object") {
    const { name, message, stack } = dumped as {
      name?: unknown;
      message?: unknown;
      stack?: unknown;
    };
    const line =
      typeof stack === "string"
        ? new RegExp(`${FILE_NAME}:(\\d+)`, "u").exec(stack)?.[1]
        : undefined;
    const base = `${typeof name === "string" ? name : "Error"}: ${typeof message === "string" ? message : ""}`;
    return oneLine(line ? `${base} (line ${line})` : base);
  }
  return oneLine(String(dumped));
}

const PREPARED_CACHE_SIZE = 16;
const prepared = new Map<string, { source?: string; error?: string }>();

/**
 * Types are stripped with sucrase, synchronously and outside the VM's interrupt handler: some
 * inputs make it take seconds. The child announces `compiled` when this returns, so the pool can
 * kill a child that is still stuck here after its compile deadline. Results are cached by code.
 */
function prepareSource(language: Language, code: string): { source?: string; error?: string } {
  if (language !== "typescript") return { source: code };
  const key = createHash("sha256").update(code).digest("hex");
  const hit = prepared.get(key);
  if (hit) return hit;
  const result = stripTypes(code);
  prepared.set(key, result);
  if (prepared.size > PREPARED_CACHE_SIZE) prepared.delete(prepared.keys().next().value!);
  return result;
}

function stripTypes(code: string): { source?: string; error?: string } {
  try {
    return {
      source: transform(code, { transforms: ["typescript"], disableESTransforms: true }).code,
    };
  } catch (error) {
    // Sucrase messages look like "Unexpected token (3:5)": position only, no paths.
    return {
      error: oneLine(`SyntaxError: ${error instanceof Error ? error.message : String(error)}`),
    };
  }
}

export async function createQuickJsEngine(language: Language): Promise<Engine> {
  const quickjs = await loadModule();
  // Compile and run a trivial program once so the first real request is warm.
  const warm = quickjs.newContext();
  warm.unwrapResult(warm.evalCode("1")).dispose();
  warm.dispose();

  return {
    prepare(request: ChildRequest): void {
      prepareSource(language, request.code);
    },
    async run(request: ChildRequest): Promise<EngineOutput> {
      const { limits } = request;
      const started = Date.now();
      const totalDeadline = started + limits.totalMs;
      let outputBytes = 0;
      let overflow = false;
      const lines: string[] = [];

      const finish = (
        status: EngineOutput["status"],
        cases: ChildCaseOutput[],
        error?: string,
      ) => ({
        status,
        cases,
        stdout: lines.join("\n"),
        ...(error ? { error } : {}),
      });
      const failAll = (status: EngineOutput["status"], error: string): EngineOutput =>
        finish(
          status,
          request.cases.map((c) => ({ index: c.index, error })),
          error,
        );

      const compiled = prepareSource(language, request.code);
      if (compiled.error) return failAll("error", compiled.error);
      if (request.mode === "function" && !IDENTIFIER.test(request.entry ?? "")) {
        return failAll("error", "The entry name is not a valid identifier");
      }
      const entryName = request.entry ?? "";

      /**
       * One fresh evaluation of the learner's code (new runtime, new global scope), then either
       * the program's top level (stdout mode) or one test case (function mode).
       */
      type Attempt =
        | { kind: "case"; output: ChildCaseOutput }
        | { kind: "loaded" }
        | { kind: "abort"; status: EngineOutput["status"]; message: string; fatal: boolean };

      const attempt = (test: ChildRequest["cases"][number] | undefined): Attempt => {
        // After an interrupt or an out-of-memory stop QuickJS can assert while freeing the runtime
        // (which aborts the child). We skip disposing then: the pool recycles the child.
        let unsafeToDispose = false;
        const isOom = (message: string) => {
          const hit = /out of memory/iu.test(message);
          if (hit) unsafeToDispose = true;
          return hit;
        };
        const deadline = Math.min(Date.now() + limits.caseMs, totalDeadline);
        const runtime = quickjs.newRuntime();
        runtime.setMemoryLimit(limits.memoryBytes);
        runtime.setMaxStackSize(STACK_BYTES);
        runtime.setInterruptHandler(() => overflow || Date.now() > deadline);
        const ctx = runtime.newContext();
        const handles: QuickJSHandle[] = [];
        const keep = (h: QuickJSHandle) => {
          handles.push(h);
          return h;
        };
        const timedOut = () => Date.now() > deadline;
        try {
          const emit = keep(
            ctx.newFunction("emit", (lineHandle) => {
              const text = ctx.getString(lineHandle);
              const size = Buffer.byteLength(text) + 1;
              if (outputBytes + size > limits.outputBytes) {
                overflow = true;
                return;
              }
              outputBytes += size;
              lines.push(text);
            }),
          );
          const bootstrap = keep(ctx.unwrapResult(ctx.evalCode(BOOTSTRAP, "harness.js")));
          const maxChars = keep(ctx.newNumber(limits.resultChars));
          const runCase = keep(
            ctx.unwrapResult(ctx.callFunction(bootstrap, ctx.undefined, emit, maxChars)),
          );

          const loaded = ctx.evalCode(compiled.source ?? "", FILE_NAME);
          if (loaded.error) {
            const message = timedOut()
              ? "Stopped: it ran too long"
              : describeVmError(ctx, loaded.error);
            loaded.error.dispose();
            if (overflow)
              return {
                kind: "abort",
                status: "too_much_output",
                message: "Too much output",
                fatal: true,
              };
            if (timedOut()) return { kind: "abort", status: "timeout", message, fatal: true };
            const memory = isOom(message);
            return { kind: "abort", status: memory ? "memory" : "error", message, fatal: true };
          }
          loaded.value.dispose();
          runtime.executePendingJobs();
          if (overflow)
            return {
              kind: "abort",
              status: "too_much_output",
              message: "Too much output",
              fatal: true,
            };
          if (!test) return { kind: "loaded" };

          // Entry lookup: a top-level function declaration, or a const/let/var bound to a function.
          const kind = ctx.unwrapResult(ctx.evalCode(`typeof ${entryName}`, "entry.js"));
          const entryType = ctx.getString(kind);
          kind.dispose();
          if (entryType === "undefined") {
            return {
              kind: "abort",
              status: "error",
              message: `entry '${entryName}' is not defined`,
              fatal: true,
            };
          }
          if (entryType !== "function") {
            return {
              kind: "abort",
              status: "error",
              message: `entry '${entryName}' is not a function`,
              fatal: true,
            };
          }
          const entry = keep(ctx.unwrapResult(ctx.evalCode(entryName, "entry.js")));

          const args = ctx.newString(JSON.stringify(test.args ?? []));
          const calls = ctx.newString(test.calls ? JSON.stringify(test.calls) : "");
          let outcome: ReturnType<QuickJSContext["callFunction"]>;
          try {
            outcome = ctx.callFunction(runCase, ctx.undefined, entry, args, calls);
          } finally {
            args.dispose();
            calls.dispose();
          }
          if (outcome.error) {
            const message = describeVmError(ctx, outcome.error);
            outcome.error.dispose();
            if (overflow)
              return {
                kind: "abort",
                status: "too_much_output",
                message: "Too much output",
                fatal: true,
              };
            if (timedOut())
              return {
                kind: "abort",
                status: "timeout",
                message: "Stopped: it ran too long",
                fatal: true,
              };
            if (isOom(message))
              return { kind: "abort", status: "memory", message: "Ran out of memory", fatal: true };
            return { kind: "case", output: { index: test.index, error: message } };
          }
          const text = ctx.getString(outcome.value);
          outcome.value.dispose();
          runtime.executePendingJobs();
          if (timedOut()) {
            return {
              kind: "abort",
              status: "timeout",
              message: "Stopped: it ran too long",
              fatal: true,
            };
          }
          const read = readCase(test.index, text);
          // The guest harness catches the VM's out-of-memory error like any other exception.
          if (read.error && isOom(read.error)) {
            return { kind: "abort", status: "memory", message: "Ran out of memory", fatal: true };
          }
          if (overflow)
            return {
              kind: "abort",
              status: "too_much_output",
              message: "Too much output",
              fatal: true,
            };
          return { kind: "case", output: read };
        } catch (error) {
          const message = oneLine(error instanceof Error ? error.message : String(error));
          const memory = isOom(message);
          return { kind: "abort", status: memory ? "memory" : "error", message, fatal: true };
        } finally {
          if (!unsafeToDispose && !overflow && !timedOut()) {
            for (const h of handles.reverse()) if (h.alive) h.dispose();
            ctx.dispose();
            runtime.dispose();
          }
        }
      };

      if (request.mode === "stdout") {
        const loaded = attempt(undefined);
        if (loaded.kind === "abort") return failAll(loaded.status, loaded.message);
        return finish(
          "ok",
          request.cases.map((c) => ({ index: c.index })),
        );
      }

      const cases: ChildCaseOutput[] = [];
      for (const test of request.cases) {
        const result = attempt(test);
        if (result.kind === "abort") {
          // A load failure or a missing entry is the same for every case; a timeout, memory or
          // output stop ends the run. Cases already finished keep their results.
          if (result.status === "error" && cases.length === 0)
            return failAll("error", result.message);
          cases.push({ index: test.index, error: result.message });
          return finish(
            result.status,
            padRemaining(request, cases, result.message),
            result.message,
          );
        }
        if (result.kind === "case") cases.push(result.output);
      }
      return finish("ok", cases);
    },
  };
}

function padRemaining(
  request: ChildRequest,
  done: ChildCaseOutput[],
  message: string,
): ChildCaseOutput[] {
  const seen = new Set(done.map((c) => c.index));
  return [
    ...done,
    ...request.cases
      .filter((c) => !seen.has(c.index))
      .map((c) => ({ index: c.index, error: message })),
  ];
}

/** The guest answers `{"v": value}` or `{"e": message}` as JSON text. */
function readCase(index: number, text: string): ChildCaseOutput {
  try {
    const parsed = JSON.parse(text) as { v?: unknown; e?: unknown };
    if (typeof parsed.e === "string") return { index, error: oneLine(parsed.e) };
    return { index, json: JSON.stringify(parsed.v ?? null) };
  } catch {
    return { index, error: "The result could not be read" };
  }
}
