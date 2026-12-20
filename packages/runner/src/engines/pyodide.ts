// Python: Pyodide (CPython compiled to WebAssembly), self-hosted from node_modules with no
// network. The guest gets no JavaScript bridge (jsglobals is empty and the FFI modules are
// blocked), no package loader, and an in-memory filesystem. Learner code runs inside one trusted
// Python function (MAIN) whose only output is a JSON string.
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ChildRequest } from "../protocol.ts";
import type { Engine, EngineOutput } from "./types.ts";

/** Directory of the self-hosted Pyodide distribution (wasm, stdlib zip, loader). */
export function pyodideDirectory(): string {
  const require = createRequire(import.meta.url);
  return path.dirname(require.resolve("pyodide/package.json"));
}

/**
 * Modules guest code may never import. This is a speed bump, not the security boundary: the
 * boundary is the empty jsglobals, the permission-restricted child and the neutered Node network
 * modules (see child.ts). Blocking `gc`, `ctypes` and the FFI modules closes the known routes to
 * a JsProxy; blocking `socket` and friends closes Emscripten's socket layer.
 */
const BLOCKED_MODULES = [
  "js",
  "pyodide_js",
  "pyodide",
  "pyodide_http",
  "_pyodide",
  "_pyodide_core",
  "_pyodide_importhook",
  "micropip",
  "gc",
  "ctypes",
  "_ctypes",
  "socket",
  "_socket",
  "ssl",
  "_ssl",
  "select",
  "selectors",
  "subprocess",
  "_posixsubprocess",
  "multiprocessing",
  "_multiprocessing",
  "webbrowser",
];

/** Modules removed from the importable stdlib (zip entries) and refused by the builtin importer. */
const REMOVED_MODULES = [
  "socket",
  "_socket",
  "ssl",
  "_ssl",
  "select",
  "selectors",
  "subprocess",
  "_posixsubprocess",
  "ctypes",
  "_ctypes",
  "multiprocessing",
  "_multiprocessing",
  "webbrowser",
  "gc",
  "_pyodide_core",
];

/**
 * Runs once at boot. Defines the long-lived helpers (`h` in the engine) and locks the interpreter
 * down. Nothing here ever sees a test case's inputs: those go to a per-case function (CASE_SOURCE).
 */
const BOOTSTRAP = `
import sys, json, time, builtins

_BLOCKED = frozenset(${JSON.stringify(BLOCKED_MODULES)})
_REMOVED = frozenset(${JSON.stringify(REMOVED_MODULES)})

class _Block:
    @staticmethod
    def find_spec(name, path=None, target=None):
        root = name.partition(".")[0]
        if root in _BLOCKED:
            raise ImportError("import of " + root + " is not allowed here")
        return None

sys.meta_path.insert(0, _Block)
for _name in list(sys.modules):
    if _name.partition(".")[0] in _BLOCKED:
        del sys.modules[_name]

# Stronger than the name block above (a guest can remove that from sys.meta_path): take the
# modules away. Pure-Python ones are deleted from the zipped stdlib's directory, so there is no
# file to import; built-in C modules are refused by the builtin importer and by _imp.
import zipimport
for _files in zipimport._zip_directory_cache.values():
    for _key in list(_files):
        if _key.replace("\\\\", "/").split("/")[0].split(".")[0] in _REMOVED:
            del _files[_key]

import importlib._bootstrap as _bootstrap
import _imp
_builtin_find_spec = _bootstrap.BuiltinImporter.find_spec.__func__
def _find_builtin_spec(cls, fullname, path=None, target=None):
    if fullname.partition(".")[0] in _REMOVED:
        return None
    return _builtin_find_spec(cls, fullname, path, target)
_bootstrap.BuiltinImporter.find_spec = classmethod(_find_builtin_spec)
_create_builtin = _imp.create_builtin
def _guarded_create_builtin(spec):
    if spec.name.partition(".")[0] in _REMOVED:
        raise ImportError("no module named " + spec.name)
    return _create_builtin(spec)
_imp.create_builtin = _guarded_create_builtin
for _name in list(sys.modules):
    if _name.partition(".")[0] in _REMOVED:
        del sys.modules[_name]

import os
os.environ.clear()
sys.executable = "python"
sys.argv = [""]
# The real host user and group ids are not the guest's business.
import posix
for _module in (os, posix):
    for _call in ("getuid", "geteuid", "getgid", "getegid"):
        setattr(_module, _call, lambda: 1000)

_dumps = json.dumps
_loads = json.loads
_clock = time.monotonic
_settrace = sys.settrace
_exec = exec
_compile = compile
_real_out, _real_err = sys.stdout, sys.stderr

class _Timeout(BaseException):
    pass

class _Overflow(BaseException):
    pass

class _Plain(Exception):
    """An error whose message is shown as is."""

class _Out:
    def __init__(self, cap):
        self.parts = []
        self.size = 0
        self.cap = cap
        self.over = False
    def write(self, s):
        text = str(s)
        if self.over:
            raise _Overflow()
        self.size += len(text.encode("utf-8", "replace"))
        if self.size > self.cap:
            self.over = True
            raise _Overflow()
        self.parts.append(text)
        return len(text)
    def flush(self):
        pass
    def isatty(self):
        return False
    def text(self):
        return "".join(self.parts)

class _Discard:
    def write(self, s):
        return len(str(s))
    def flush(self):
        pass
    def isatty(self):
        return False

def _where(tb):
    line = None
    while tb is not None:
        if tb.tb_frame.f_code.co_filename == "<learner>":
            line = tb.tb_lineno
        tb = tb.tb_next
    return line

def _describe(exc):
    if isinstance(exc, _Plain):
        return str(exc)
    kind = type(exc).__name__
    try:
        message = str(exc)
    except BaseException:
        message = ""
    text = kind + (": " + message if message else "")
    text = text.split("\\n")[0][:200]
    line = _where(exc.__traceback__)
    return text + (" (line " + str(line) + ")" if line else "")

def _tracer_for(deadline):
    def tracer(frame, event, arg):
        if _clock() > deadline:
            raise _Timeout()
        return tracer
    return tracer

_INF = float("inf")

def _jsonable(v, depth=0):
    if depth > 100:
        raise _Plain("returned data nested too deeply to compare")
    if v is None or isinstance(v, (bool, str, int)):
        return
    if isinstance(v, float):
        if v != v or v == _INF or v == -_INF:
            raise _Plain("returned NaN or Infinity, not a JSON value")
        return
    if isinstance(v, (list, tuple)):
        for item in v:
            _jsonable(item, depth + 1)
        return
    if isinstance(v, dict):
        for key, item in v.items():
            if not isinstance(key, str):
                raise _Plain("returned a dict with non-string keys, not a JSON value")
            _jsonable(item, depth + 1)
        return
    name = type(v).__name__
    if name in ("coroutine", "async_generator"):
        raise _Plain("Async functions are not supported here")
    raise _Plain("returned " + name + ", not a JSON value")

class _Run:
    """One request: the compiled learner code and its captured output."""
    def __init__(self, source, output_bytes):
        self.error = None
        self.code = None
        self.out = _Out(output_bytes)
        try:
            self.code = _compile(source, "<learner>", "exec")
        except SyntaxError as exc:
            self.error = "SyntaxError: " + str(exc.msg) + " (line " + str(exc.lineno) + ")"
            return
        sys.stdout, sys.stderr = self.out, _Discard()
    def text(self):
        return self.out.text()
    def finish(self):
        sys.stdout, sys.stderr = _real_out, _real_err
        _settrace(None)
        return self.out.text()
`;

/**
 * Compiled afresh for EVERY case, in a new namespace, and called with only that case's inputs
 * (converted by Pyodide, never parsed by Python code that learner code could have patched).
 * Later cases' inputs stay in JavaScript, which the guest cannot reach, until their turn.
 * `h` is the long-lived helper namespace; the function returns one JSON line.
 */
const CASE_SOURCE = `
def run_case(h, run, mode, entry, args, calls, case_s, max_chars):
    dumps = h["_dumps"]
    Timeout, Overflow, Plain = h["_Timeout"], h["_Overflow"], h["_Plain"]
    clock, settrace = h["_clock"], h["_settrace"]
    def reply(state, message=None, text=None):
        return dumps({"state": state, "message": message, "json": text})
    ns = {"__name__": "__main__", "__builtins__": h["builtins"]}
    try:
        settrace(h["_tracer_for"](clock() + case_s))
        h["_exec"](run.code, ns)
        if mode == "stdout":
            settrace(None)
            return reply("ok")
        fn = ns.get(entry)
        if fn is None:
            settrace(None)
            return reply("entry", "entry '" + str(entry) + "' is not defined")
        if not callable(fn):
            settrace(None)
            return reply("entry", "entry '" + str(entry) + "' is not a function")
        value = fn(*args)
        if calls is not None:
            if not callable(value):
                raise Plain("Expected the function to return a function")
            results = []
            for call in calls:
                item = value(*call)
                h["_jsonable"](item)
                results.append(item)
            value = results
        else:
            h["_jsonable"](value)
        settrace(None)
        text = dumps(value, allow_nan=False)
        if len(text) > max_chars:
            raise Plain("The result is too large to compare")
        return reply("ok", None, text)
    except Timeout:
        return reply("timeout", "Stopped: it ran too long")
    except Overflow:
        return reply("too_much_output", "Too much output")
    except MemoryError:
        return reply("memory", "Ran out of memory")
    except SystemExit as exc:
        # A program may end itself cleanly with sys.exit(), sys.exit(None) or sys.exit(0).
        if mode == "stdout" and (exc.code is None or exc.code == 0):
            settrace(None)
            return reply("ok")
        return reply("case_error", h["_describe"](exc))
    except BaseException as exc:
        return reply("case_error", h["_describe"](exc))
    finally:
        settrace(None)
`;

type PyodideModule = typeof import("pyodide");
/**
 * Pyodide converts JavaScript `null` to its own `jsnull` object and `undefined` to `None`. Test
 * data is JSON, where null means None, so the nulls are rewritten before conversion.
 */
function nullsToUndefined(value: unknown): unknown {
  if (value === null) return undefined;
  if (Array.isArray(value)) return value.map(nullsToUndefined);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, nullsToUndefined(v)]),
    );
  }
  return value;
}

type PyProxyLike = { destroy(): void; get(name: string): unknown };
type PyCallable = ((...args: unknown[]) => unknown) & { destroy(): void };

export async function createPyodideEngine(): Promise<Engine> {
  const directory = pyodideDirectory();
  const { loadPyodide }: PyodideModule = await import(
    pathToFileURL(path.join(directory, "pyodide.mjs")).href
  );
  const pyodide = await loadPyodide({
    indexURL: `${directory}/`,
    jsglobals: {},
    stdout: () => {},
    stderr: () => {},
    env: {},
    args: [],
  });
  const helpers = pyodide.runPython("{}") as PyProxyLike;
  pyodide.runPython(BOOTSTRAP, { globals: helpers as never });
  // Make the JavaScript bridge modules unreachable even if guest code re-installs Python's import
  // hooks: unregister them from Pyodide's own finder. (pyodide.ffi needs pyodide_js, so it goes too.)
  for (const name of ["js", "pyodide_js"]) {
    try {
      pyodide.unregisterJsModule(name);
    } catch {
      // Not registered under that name in this Pyodide version: the import block still applies.
    }
  }
  const newRun = helpers.get("_Run") as PyCallable;

  type CaseReply = {
    state: "ok" | "entry" | "case_error" | "timeout" | "memory" | "too_much_output";
    message: string | null;
    json: string | null;
  };

  /** One case, in a freshly compiled namespace, with only this case's inputs. */
  const runOneCase = (
    run: PyProxyLike,
    request: ChildRequest,
    test: ChildRequest["cases"][number],
    caseSeconds: number,
  ): CaseReply => {
    const caseNamespace = pyodide.runPython("{}") as PyProxyLike;
    pyodide.runPython(CASE_SOURCE, { globals: caseNamespace as never });
    const runCase = caseNamespace.get("run_case") as PyCallable;
    const args = pyodide.toPy(nullsToUndefined(test.args ?? []));
    const calls = test.calls ? pyodide.toPy(nullsToUndefined(test.calls)) : undefined;
    try {
      const raw = runCase(
        helpers,
        run,
        request.mode,
        request.entry ?? null,
        args,
        calls,
        caseSeconds,
        request.limits.resultChars,
      ) as string;
      return JSON.parse(raw) as CaseReply;
    } finally {
      args.destroy();
      calls?.destroy();
      runCase.destroy();
      caseNamespace.destroy();
    }
  };

  // Warm run: compiles the harness paths once.
  {
    const run = newRun("x = 1", 100) as PyProxyLike & { finish(): string };
    runOneCase(
      run,
      { id: 0, mode: "stdout", code: "x = 1", cases: [{ index: 0 }], limits: {} as never },
      { index: 0 },
      2,
    );
    run.finish();
    run.destroy();
  }

  return {
    async run(request: ChildRequest): Promise<EngineOutput> {
      const { limits } = request;
      const totalDeadline = Date.now() + limits.totalMs;
      const run = newRun(request.code, limits.outputBytes) as PyProxyLike & {
        error: string | null;
        finish(): string;
      };
      let stdout = "";
      const failAll = (status: EngineOutput["status"], message: string): EngineOutput => {
        stdout = run.finish();
        return {
          status,
          error: message,
          stdout,
          cases: request.cases.map((c) => ({ index: c.index, error: message })),
        };
      };
      try {
        if (run.error) return failAll("error", run.error);
        const cases: EngineOutput["cases"] = [];
        for (const test of request.cases) {
          const remaining = totalDeadline - Date.now();
          const caseSeconds = Math.min(limits.caseMs, remaining) / 1000;
          if (caseSeconds <= 0) {
            cases.push({ index: test.index, error: "Stopped: it ran too long" });
            return finish("timeout", cases, "Stopped: it ran too long");
          }
          const reply = runOneCase(run, request, test, caseSeconds);
          if (reply.state === "ok") {
            cases.push(
              reply.json === null ? { index: test.index } : { index: test.index, json: reply.json },
            );
            if (request.mode === "stdout") break;
            continue;
          }
          const message = reply.message ?? "Error";
          if (reply.state === "case_error") {
            cases.push({ index: test.index, error: message });
            // The program IS the case in stdout mode: an uncaught exception ends the run as an
            // error, keeping what it printed first (it must never pass on the lines before it).
            if (request.mode === "stdout") return finish("error", cases, message);
            continue;
          }
          const status = reply.state === "entry" ? "error" : reply.state;
          // A load failure or a missing entry is the same for every case; the rest stop the run.
          if (status === "error" && cases.length === 0) return failAll("error", message);
          cases.push({ index: test.index, error: message });
          return finish(status, cases, message);
        }
        return finish("ok", cases);
      } finally {
        run.finish();
        run.destroy();
      }

      function finish(
        status: EngineOutput["status"],
        done: EngineOutput["cases"],
        error?: string,
      ): EngineOutput {
        stdout = run.finish();
        const seen = new Set(done.map((c) => c.index));
        const rest =
          status === "ok" && request.mode !== "stdout"
            ? []
            : request.cases.filter((c) => !seen.has(c.index));
        const padded =
          request.mode === "stdout" && status === "ok"
            ? request.cases.map((c) => ({ index: c.index }))
            : [...done, ...rest.map((c) => ({ index: c.index, error: error ?? "No result" }))];
        return { status, cases: padded, stdout, ...(error ? { error } : {}) };
      }
    },
  };
}
