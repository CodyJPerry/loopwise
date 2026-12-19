# runner: the code sandbox

Runs JavaScript, TypeScript and Python written by a learner or by a model, and reports which tests
pass. Nothing here calls an LLM. The web app and the worker use one `RunnerPool` each (generation
checks a reference solution before saving it; the app runs examples, hidden tests and graded
submissions).

```ts
import { RunnerPool } from "runner";

const pool = new RunnerPool();
const result = await pool.run({
  language: "python", // "javascript" | "typescript" | "python"
  mode: "function", // or "stdout"
  entry: "make_counter",
  code,
  cases: [{ index: 0, visible: true, args: [], calls: [[], [], []], expected: [1, 2, 3] }],
  reveal: "first_failure", // "visible" (default) | "first_failure" | "none"
});
await pool.shutdown(); // kills every child
```

## Harness semantics

- **function mode.** `value = entry(...args)`. If `calls` is present, `value` must be a function and
  each element of `calls` is one call to it; the list of return values is the result. The result is
  converted to JSON (Python: `json.dumps`, so tuples become lists; sets and other types are an
  error) and compared with `expected` by JSON deep equality (object key order does not matter).
  `undefined` becomes `null`. Async functions are not supported.
- **stdout mode.** The program runs once with no input. Captured console or `print` output is split
  into lines, trailing whitespace is trimmed from each line and trailing blank lines are dropped,
  then compared with `expected` (an array of strings). Every case in the request is compared with
  that one run.
- **Results.** `{ status, results[], stdout, durationMs, error? }`. `status` is `ok`, `error` (the
  code did not load: syntax error, entry not defined), `timeout`, `memory` or `too_much_output`.
  `expected` and `got` are returned only where `reveal` allows: visible cases, plus the first
  failing hidden case for `first_failure`. Error text is one line, with no host paths.
- **TypeScript** is transpiled with sucrase (types stripped) and run as JavaScript. Types are not
  checked.

## Limits (defaults, per request)

The numbers marked (contract) are imported from `CODE_LIMITS` in `contracts`, never hard-coded here.
Numbers compare with the contract tolerance (1e-9, relative). Every case starts from a fresh evaluation of the learner's code, so no case sees another's state. `challengeRunInput(challenge, code, "examples" | "tests" | "all")` turns a `CodeChallenge` into a request (examples numbered first).

| Limit              | Value                               | Enforced by                                            |
| ------------------ | ----------------------------------- | ------------------------------------------------------ |
| CPU per test       | 2 s                                 | QuickJS interrupt handler; Python trace hook           |
| Whole request      | min(6 s, cases x 2 s) + 0.5 s grace | the pool kills the child                               |
| TypeScript compile | 1.5 s                               | the child announces `compiled`; the pool kills it late |
| Memory             | 64 MB (QuickJS heap)                | `setMemoryLimit`; Python: resident-memory watchdog     |
| Resident memory    | 600 MB JS / 900 MB Py               | the pool polls `ps` every 200 ms and kills the child   |
| Captured output    | 10 KB                               | the console shim; the run stops with `too_much_output` |
| One result as JSON | 64 KB                               | the harness refuses it                                 |
| Code (contract)    | 20 KB                               | the pool refuses before running                        |
| Request / reply    | 256 KB / 1 MB per line              | pool and child                                         |
| Queue, cases       | 64 waiting, 50 per call             | the pool rejects with "busy"                           |

## How the child is started

`RunnerPool` runs `process.execPath` with these arguments, a **fresh empty `env: {}`**, a private
temp directory as `cwd`, stdin/stdout pipes and stderr discarded:

```
node --permission
     --allow-fs-read=<packages/runner/package.json>
     --allow-fs-read=<packages/runner/src>
     --allow-fs-read=<packages/runner/node_modules>
     --allow-fs-read=<each pnpm store folder of pyodide, quickjs-emscripten-core,
                      @jitl/quickjs-wasmfile-release-sync, sucrase and their dependencies>
     --max-old-space-size=256
     --disallow-code-generation-from-strings
     --no-experimental-websocket
     --no-addons
     src/child.ts <language>
```

Not granted: `--allow-fs-write`, `--allow-child-process`, `--allow-worker`, `--allow-addons`,
`--allow-wasi`. `ws` (Pyodide's optional websocket client) and `@types/emscripten` are left off
the read list. `childArgs()` in `src/spawn.ts` builds the real list, and `test/escape.test.ts`
asserts the properties above. Node runs `child.ts` directly (native type stripping), so there is
no build step. Parent-side files import with `.js` extensions; child-side files with `.ts`.

Protocol: newline-delimited JSON on stdio, one request id per line. The child boots once
(`{"ready":true}`), then answers each request. **Expected values never enter the sandbox**: the
child returns the JSON text of each result and the parent compares.

## Pool lifecycle

One lazily started child per language, a FIFO queue per language, the two languages run side by
side. A child is killed and replaced when a request times out, hits the memory watchdog, floods
output, crashes or sends garbage, and after 200 runs. A plain code error does not recycle it.
**A Python child is replaced after every request**: Pyodide cannot be reset in place (learner code
may have patched modules or harness objects), and the replacement boots (about 1.3 s) in the
background while the learner reads the result. Resident memory is read before each request (a child
already over its limit is replaced first, so the guest is never blamed for it) and after each
response (a burst that finished before the 200 ms watchdog looked is still a `memory` stop).
A request over the pool's queue limit rejects with `RunnerBusyError`. `shutdown()` kills every child
and removes the temp directory; an `exit` hook kills children if the process ends without calling
it. Wire `shutdown()` into the worker's and the web process's shutdown path.

Bundlers: the pool locates `child.ts` from its own file location. A bundler that moves source files
breaks that: pass `packageDir` (the folder of this package) to `RunnerPool`, as the web app does.
Every file here imports siblings with a `.ts` extension (Turbopack cannot map `.js` to `.ts`).

## Measured latency (Apple Silicon, Node 24.15, 3 cold starts, 25 warm runs)

A five-case request with a closure factory.

| Language   | Cold (spawn + boot + first run) | Warm, round trip (median, p95) | Inside the child |
| ---------- | ------------------------------- | ------------------------------ | ---------------- |
| JavaScript | 159 / 160 / 161 ms              | 0.9 ms, 1.3 ms                 | 1 ms             |
| TypeScript | 158 / 152 / 174 ms              | 1.1 ms, 1.4 ms                 | 1 ms             |
| Python     | 1320 / 1453 / 1219 ms           | 0.5 ms, 0.7 ms                 | under 1 ms       |

Idle resident memory: JavaScript child about 105 MB, Python child about 224 MB. After a kill the
Python replacement takes about 1.3 s to boot, in the background.

## Threat model

**Assets.** The learner's machine and files, `.env` and its secrets, the database, the network,
and the hidden tests and reference solutions (answer keys).

**Who supplies code.** The learner (typing into the workspace) and the generator model (reference
solutions, which are run to verify them). Both are treated as untrusted. The deployment is a
single local user, so this is not a defence against a determined local attacker, who already owns
the machine. It protects against model-written code and honest mistakes (infinite loops, huge
allocations, accidental file or network access) and makes deliberate misuse hard.

**Layers, outermost first.**

1. **The Node server never runs guest code.** It lives in a child process.
2. **Node permission model.** The child can read only the folders above, write nothing, spawn
   nothing, start no workers or addons. Its environment is empty (macOS adds
   `__CF_USER_TEXT_ENCODING` to every process; nothing else is present). Verified by tests that run
   a child with the same flags and try to read `/etc/hosts`, the project `.env` and the home
   directory, write to `/tmp`, spawn a process, start a worker and call `process.binding`.
3. **WebAssembly interpreters.** QuickJS has no host API beyond one bridge function that receives a
   string (a console line); values leave as JSON text only, never as live handles. Pyodide is
   given an empty `jsglobals`, so Python's `js` module has nothing to expose. Both run inside
   WebAssembly linear memory.
4. **Python hardening.** A meta-path finder blocks `js`, `pyodide_js`, `pyodide`, `_pyodide`,
   `gc`, `ctypes`, `socket`, `subprocess`, `select`, `ssl` and others. Because Python code can
   restore its own import machinery, the real barrier is that `js` and `pyodide_js` are
   **unregistered from Pyodide's finder**: a test restores `sys.meta_path`, re-adds the finder and
   still cannot import them, and a scan finds no live JsProxy object. `os.environ` is cleared,
   `sys.executable` and `sys.argv` are scrubbed, and the filesystem is Emscripten's in-memory one
   (a test confirms `/etc/passwd`, the project `.env`, `/proc` and the home directory are not
   readable and that files written by the guest never appear on the host).
5. **`--disallow-code-generation-from-strings`** removes the `Function("return process")()` step
   that turns a JS-object handle into the host global.
6. **Network builtins neutered in the child.** Before any guest code, `child.ts` replaces every
   function in `net`, `tls`, `dgram`, `http`, `https`, `http2`, `dns`, `child_process`, `cluster`
   and `worker_threads` with a refusal, and deletes `fetch`, `WebSocket`, `EventSource` and
   `XMLHttpRequest`. Pyodide's socket layer needs `ws`, which is not on the read allow-list. A test
   restores Python's imports, opens a socket and aims it at a canary TCP server: it is never
   contacted.
7. **Resource limits and kills** (table above). A guest that disables its own time check is killed
   by the parent at the hard deadline.
8. **The parent trusts nothing it receives.** One bounded JSON line per reply, parsed with
   `JSON.parse`, compared with a plain deep-equal over data. Expected values are held only in the
   parent.

**What Node's permission model cannot enforce (Node 24).**

- **Network.** There is no network permission flag. A guest that somehow reached a Node network
  builtin could connect out. Compensating controls are 3 to 6 above; a test records that the bare
  flags would still allow a connection (`KNOWN LIMIT`) so the gap is visible and a future Node
  switch gets adopted.
- **Memory.** Neither `--max-old-space-size` (JS heap only) nor the permission model bounds
  WebAssembly memory. QuickJS enforces its own 64 MB; Python is bounded by the resident-memory
  watchdog, which polls every 200 ms, so a very fast allocation burst can briefly exceed the limit
  before the kill.
- **CPU.** Nothing at the process level. The deadline and the kill are the control. An orphaned
  child (parent killed with SIGKILL) ends when its stdin closes, unless it is inside a tight
  loop, which the in-VM time checks stop within the per-test budget unless a Python guest has
  disabled its own trace hook.
- **Reading.** A determined Python guest that gets around items 4 and 5 and reaches Node's `fs`
  could read the allow-listed package folders (public library code). It could not read anything
  else or write.

**Known residual risks.**

- Guest code can alter its own interpreter's globals (patch `JSON.stringify`, `json.dumps`,
  builtins). The harness captures the pristine functions before guest code runs and the comparison
  happens in the parent, so a guest cannot turn a wrong answer into a pass (tested). Python state
  never reaches the next request (the child is replaced every time); inside one request, every case
  runs from a freshly built namespace and receives only its own inputs, which Pyodide converts
  without any Python code that learner code could have patched. A determined guest can still tamper
  with long-lived harness helpers during a request, but a later case's inputs are never in guest
  memory before that case runs.
- Python modules `socket`, `ssl`, `select`, `selectors`, `subprocess`, `ctypes`, `multiprocessing`
  and `webbrowser` are deleted from the stdlib zip's directory, and the built-in `gc`, `_socket`,
  `select`, `_posixsubprocess`, `_ctypes`, `_pyodide_core` are refused by the builtin importer and by
  `_imp.create_builtin`, in addition to the name block. `os.getuid()` and friends return 1000.
- Within one request a Python guest can stash earlier cases' inputs (for example on `builtins`) and
  return them from a later case. The only channel out is `firstFailure.got` in practice Check,
  which already shows that test's expected value; assessments reveal nothing. Accepted.
- A Run followed by a Check (or any second Python request) within about 1.3 s waits for the
  replacement child to boot.
- QuickJS recursion depth is bounded at roughly 2000 simple frames: raising the 256 KB stack limit
  corrupts the WebAssembly stack (QuickJS aborts while freeing the runtime).
- `ps` is used for the memory watchdog (macOS and Linux). On other platforms the watchdog does
  nothing and the hard deadline is the only backstop.
- The read allow-list assumes pnpm's layout. With a flat `node_modules` it becomes the whole
  `node_modules` folder (still no project source or secrets).

## Tests

`pnpm --filter runner test` starts real children (about 35 s). Files run one at a time.

- `test/harness.test.ts`: pass and fail in all three languages, function and calls and stdout modes,
  reveal rules, expected values never reach the sandbox, clean error text with no host paths.
- `test/limits.test.ts`: infinite loops (JS, Python, Python with the trace hook disabled), the total
  budget, memory bombs, output floods, oversized results, recursion, code and request size limits,
  FIFO queueing, a queue flood, recycling, recovery after kills, shutdown leaves no processes.
- `test/spec.test.ts`: the contract semantics (tolerance, JSON conversion, entry lookup, fresh state).
- `test/hardening.test.ts`: the audit fixes: one case at a time, state not surviving requests,
  removed modules, memory bursts, slow TypeScript, QuickJS teardown, huge replies, stalls, queue limits.
- `test/escape.test.ts`: JavaScript (`globalThis` probing, `require`, `process`, `import()`, `fetch`,
  `eval`, constructor chains, hostile return values, tampering with `JSON.stringify`), Python
  (`import js`, `pyodide_js`, `socket`, `subprocess`, `ctypes`, `gc`, `importlib`, `open('/etc/passwd')`,
  `os.environ`, restoring the import machinery, a canary socket), and the child's permission flags.

## Extending

Add a language: a new engine in `src/engines/` that implements `Engine`, register it in `child.ts`
and `LANGUAGES`, add its package to the allow-list in `src/spawn.ts`, and add escape tests first.
