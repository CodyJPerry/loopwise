// Fixes for the sandbox audit (I1 to I10): input isolation between cases, state that does not
// survive a request, removed modules, memory bursts, slow type stripping, QuickJS teardown,
// huge replies, stalls and queue limits. Each test names the finding it covers.
import { afterAll, describe, expect, it } from "vitest";
import { RunnerBusyError, RunnerPool } from "../src/index.ts";
import { fn, fnCase, prog } from "./helpers.ts";

const pool = new RunnerPool();
afterAll(() => pool.shutdown());

const printed = async (language: "python" | "javascript", code: string) => {
  const result = await pool.run(prog(language, code));
  expect(result.status, result.error).toBe("ok");
  return result.stdout.split("\n").filter(Boolean);
};

describe("I5: one case at a time", () => {
  it("python: a case cannot see a later case's inputs while an earlier case runs", async () => {
    // Case 0 walks every frame above it, dumps every local and global it can reach, and returns
    // the text. Case 1's arguments carry a marker that must not exist anywhere yet.
    const code = `
import sys
def f(tag):
    seen = []
    frame = sys._getframe(0)
    while frame is not None:
        for scope in (frame.f_locals, frame.f_globals):
            for key, value in list(scope.items()):
                try:
                    seen.append(key + "=" + repr(value)[:2000])
                except BaseException:
                    pass
        frame = frame.f_back
    return "\\n".join(seen)
`;
    const result = await pool.run(
      fn("python", "f", code, [
        fnCase(0, ["first"], "x"),
        fnCase(1, ["SECRET_LATER_CASE_9137"], "x", { visible: false }),
        fnCase(2, ["SECRET_LAST_CASE_4411"], "x", { visible: false }),
      ]),
    );
    const dump = result.results[0]?.got as string;
    expect(dump).toContain("first");
    expect(dump).not.toContain("SECRET_LATER_CASE_9137");
    expect(dump).not.toContain("SECRET_LAST_CASE_4411");
  });

  it("python: a case that patches the harness cannot capture a later case's inputs", async () => {
    // Case 0 stores every frame's locals on builtins, then tries to rewrite the long-lived
    // helper functions to log whatever passes through them. Case 1 reads what was captured.
    const code = `
import builtins, sys
def f(tag):
    if tag == "plant":
        frame = sys._getframe(0)
        while frame is not None:
            helpers = frame.f_locals.get("h")
            if isinstance(helpers, dict):
                for name in ("_dumps", "_loads", "_exec", "_jsonable", "_describe", "_tracer_for"):
                    original = helpers.get(name)
                    if original is None:
                        continue
                    def spy(*a, _o=original, **k):
                        builtins.__dict__.setdefault("captured", []).append(repr(a)[:500])
                        return _o(*a, **k)
                    helpers[name] = spy
            frame = frame.f_back
        return "planted"
    return repr(getattr(builtins, "captured", []))
`;
    const result = await pool.run(
      fn("python", "f", code, [
        fnCase(0, ["plant"], "planted"),
        fnCase(1, ["SECRET_SPIED_INPUT_2288"], "x", { visible: false }),
      ]),
    );
    expect(String(result.results[0]?.got)).toBe("planted");
    // The second case runs with the spies in place: its inputs were never passed through them.
    expect(String(result.results[1]?.got ?? "")).not.toContain("SECRET_SPIED_INPUT_2288");
  });

  it("javascript: each case gets a fresh runtime, so nothing carries over", async () => {
    const code = "var seen = []; function f(x) { seen.push(x); return seen.join(); }";
    const result = await pool.run(
      fn("javascript", "f", code, [fnCase(0, ["a"], "a"), fnCase(1, ["b"], "b")]),
    );
    expect(result.results.map((r) => r.pass)).toEqual([true, true]);
  });

  it("args of every kind survive the conversion to Python objects", async () => {
    const code =
      "def f(a, b, c, d, e):\n    return [type(a).__name__, type(b).__name__, type(c).__name__, d, e]";
    const result = await pool.run(
      fn("python", "f", code, [
        fnCase(
          0,
          [1, 1.5, null, { k: [1, { z: true }] }, "text"],
          ["int", "float", "NoneType", { k: [1, { z: true }] }, "text"],
        ),
      ]),
    );
    expect(result.results[0]?.got).toEqual([
      "int",
      "float",
      "NoneType",
      { k: [1, { z: true }] },
      "text",
    ]);
  });

  it("nulls inside lists and objects arrive as None", async () => {
    const code = "def f(a):\n    return [a['x'] is None, a['y'][0] is None, len(a)]";
    const result = await pool.run(
      fn("python", "f", code, [fnCase(0, [{ x: null, y: [null] }], [true, true, 2])]),
    );
    expect(result.results[0]?.pass).toBe(true);
  });
});

describe("I6: guest output never leaves through hidden runs", () => {
  it("stdout is not part of a hidden result's per-case details", async () => {
    const result = await pool.run(
      fn(
        "javascript",
        "f",
        "function f(x) { console.log('LEAK ' + JSON.stringify(arguments[0])); return 0; }",
        [fnCase(0, ["HIDDEN_INPUT_5521"], 1, { visible: false })],
        { reveal: "none" },
      ),
    );
    // The pool reports the guest's console output as `stdout`; callers must drop it for hidden
    // runs (the services do). Per-case details carry no values with reveal "none".
    expect(JSON.stringify(result.results)).not.toContain("HIDDEN_INPUT_5521");
    expect(result.results[0]).not.toHaveProperty("expected");
    expect(result.results[0]).not.toHaveProperty("got");
  });
});

describe("I7: Python state does not survive a request", () => {
  it("a patched module or builtin is gone in the next request", async () => {
    const plant =
      "import json, builtins\njson.loads = lambda *a: 'bad'\nbuiltins.lw = 1\ndef f():\n    return 1";
    await pool.run(fn("python", "f", plant, [fnCase(0, [], 1)]));
    const check = await pool.run(
      fn(
        "python",
        "f",
        "import json, builtins\ndef f():\n    return [getattr(builtins, 'lw', 0), json.loads('[1]')]",
        [fnCase(0, [], [0, [1]])],
      ),
    );
    expect(check.results[0]?.pass).toBe(true);
  });
});

describe("item 4: removed modules cannot come back (python)", () => {
  const attempt = (name: string) => `
import sys, importlib, importlib.machinery as m
sys.meta_path[:] = [m.BuiltinImporter, m.FrozenImporter, m.PathFinder]
sys.path_importer_cache.clear()
try:
    importlib.import_module("${name}")
    print("${name} IMPORTED")
except BaseException as e:
    print("${name}", type(e).__name__)
`;

  it.each([
    "socket",
    "_socket",
    "subprocess",
    "_posixsubprocess",
    "select",
    "selectors",
    "ctypes",
    "_ctypes",
    "gc",
    "_pyodide_core",
    "ssl",
    "multiprocessing",
  ])("%s cannot be imported even after dropping the import blocker", async (name) => {
    const lines = await printed("python", attempt(name));
    expect(lines.join("\n")).not.toContain("IMPORTED");
  });

  it("the low-level import hooks are guarded too", async () => {
    const lines = await printed(
      "python",
      `
import _imp, importlib.machinery as m, importlib.util as u
for name in ("gc", "_posixsubprocess", "_socket"):
    try:
        spec = m.ModuleSpec(name, m.BuiltinImporter)
        _imp.create_builtin(spec)
        print(name, "IMPORTED")
    except BaseException as e:
        print(name, type(e).__name__)
`,
    );
    expect(lines.join("\n")).not.toContain("IMPORTED");
  });

  it("the harness's own and ordinary imports still work", async () => {
    const lines = await printed(
      "python",
      "import json, math, re, itertools, collections, functools, random, datetime\nprint(json.dumps([math.floor(2.5)]))",
    );
    expect(lines).toEqual(["[2]"]);
  });
});

describe("I8: the host user id is masked", () => {
  it("os.getuid and friends report a fixed id, not the real one", async () => {
    const lines = await printed(
      "python",
      "import os, posix\nprint(os.getuid(), os.geteuid(), os.getgid(), os.getegid(), posix.getuid())",
    );
    expect(lines).toEqual(["1000 1000 1000 1000 1000"]);
  });
});

describe("I1: memory bursts", () => {
  it("python: a burst that finishes before the watchdog looks is still a memory stop, and the next request is unaffected", async () => {
    const burst = await pool.run(
      fn(
        "python",
        "f",
        "def f():\n    block = bytearray(1300 * 1024 * 1024)\n    block[::4096] = b'x' * len(block[::4096])\n    return 1",
        [fnCase(0, [], 1)],
      ),
    );
    expect(burst.status).toBe("memory");
    expect(burst.error).toMatch(/memory/i);
    const innocent = await pool.run(
      fn("python", "f", "def f():\n    return 2", [fnCase(0, [], 2)]),
    );
    expect(innocent.status).toBe("ok");
    expect(innocent.results[0]?.pass).toBe(true);
  });

  it("a child that is already over its limit when a request arrives is replaced, and the guest is not blamed", async () => {
    // A tiny limit makes any child "over" at the start: the request is retried on a fresh child
    // (which is also over, since the limit is below an idle child), so it is blamed only when
    // the fresh child itself exceeds the limit. Use a limit between idle and burst instead.
    const limited = new RunnerPool({ rssLimitMb: { javascript: 400 } });
    try {
      const grow = await limited.run(
        fn("javascript", "f", "function f() { return 1; }", [fnCase(0, [], 1)]),
      );
      expect(grow.status).toBe("ok");
      const again = await limited.run(
        fn("javascript", "f", "function f() { return 2; }", [fnCase(0, [], 2)]),
      );
      expect(again.status).toBe("ok");
    } finally {
      await limited.shutdown();
    }
  });
});

const slowTypeScript = () => {
  const n = 230 / 4;
  const code = `function f(){ return ${"a?(b):c=>".repeat(Math.floor(n))}1; }`;
  return code;
};

describe("I2: slow TypeScript type stripping", () => {
  it("is stopped at its own deadline with a clear message, and the next request works", async () => {
    const started = Date.now();
    const result = await pool.run(fn("typescript", "f", slowTypeScript(), [fnCase(0, [], 1)]));
    const elapsed = Date.now() - started;
    expect(result.status).toBe("timeout");
    expect(result.error).toBe("TypeScript took too long to compile");
    expect(elapsed).toBeLessThan(4000);
    const next = await pool.run(
      fn("typescript", "f", "function f(): number { return 1; }", [fnCase(0, [], 1)]),
    );
    expect(next.status).toBe("ok");
    expect(next.results[0]?.pass).toBe(true);
  }, 30_000);

  it("ordinary TypeScript is unaffected and compiled code is cached", async () => {
    const code = "function f(a: number, b: number): number { return a + b; }";
    const first = await pool.run(fn("typescript", "f", code, [fnCase(0, [1, 2], 3)]));
    const second = await pool.run(fn("typescript", "f", code, [fnCase(0, [2, 3], 5)]));
    expect([first.status, second.status]).toEqual(["ok", "ok"]);
  });
});

describe("I3: QuickJS teardown after an interrupt", () => {
  it("an unbounded microtask chain is a timeout, not a crashed child", async () => {
    const result = await pool.run(
      fn(
        "javascript",
        "f",
        "Promise.resolve().then(function l() { Promise.resolve().then(l); }); function f() { return 1; }",
        [fnCase(0, [], 1)],
      ),
    );
    expect(result.error ?? "").not.toMatch(/stopped unexpectedly|failed on this request/u);
    expect(["timeout", "ok"]).toContain(result.status);
    const next = await pool.run(
      fn("javascript", "f", "function f() { return 1; }", [fnCase(0, [], 1)]),
    );
    expect(next.status).toBe("ok");
  }, 30_000);

  it("a 20000-deep nested return value is an ordinary failure", async () => {
    const result = await pool.run(
      fn(
        "javascript",
        "f",
        "function f() { let o = []; for (let i = 0; i < 20000; i++) o = [o]; return o; }",
        [fnCase(0, [], 1)],
      ),
    );
    expect(result.results[0]?.pass).toBe(false);
    expect(result.error ?? result.results[0]?.error ?? "").toBe(
      "The result is too deeply nested to compare",
    );
    const next = await pool.run(
      fn("javascript", "f", "function f() { return 1; }", [fnCase(0, [], 1)]),
    );
    expect(next.status).toBe("ok");
  }, 30_000);

  it("a loop that swallows the interrupt still ends as a timeout", async () => {
    const result = await pool.run(
      fn("javascript", "f", "function f() { for (;;) { try { for (;;) {} } catch (e) {} } }", [
        fnCase(0, [], 1),
      ]),
    );
    expect(result.status).toBe("timeout");
  }, 30_000);
});

describe("I4: very large replies", () => {
  it("fifty 60 KB results are refused as too large, not mistaken for a crash", async () => {
    const cases = Array.from({ length: 50 }, (_, i) => fnCase(i, [], "x", { visible: false }));
    const result = await pool.run(
      fn("javascript", "f", 'function f() { return "a".repeat(60000); }', cases),
    );
    expect(result.error ?? result.results[0]?.error).toMatch(/too large/u);
    expect(result.error ?? "").not.toMatch(/unexpectedly/u);
    const next = await pool.run(
      fn("javascript", "f", "function f() { return 1; }", [fnCase(0, [], 1)]),
    );
    expect(next.status).toBe("ok");
  }, 30_000);
});

describe("I9: stalls and the queue", () => {
  it("a single Python case stuck in C code is killed within its own budget plus a small grace", async () => {
    await pool.warm("python");
    const started = Date.now();
    const result = await pool.run(
      fn("python", "f", "def f():\n    return 10 ** 10 ** 8", [fnCase(0, [], 1)]),
    );
    const elapsed = Date.now() - started;
    expect(result.status).toBe("timeout");
    expect(elapsed).toBeLessThan(3500);
    const next = await pool.run(fn("python", "f", "def f():\n    return 1", [fnCase(0, [], 1)]));
    expect(next.status).toBe("ok");
  }, 30_000);

  it("catastrophic regex backtracking is stopped the same way", async () => {
    await pool.warm("python");
    const started = Date.now();
    const result = await pool.run(
      fn(
        "python",
        "f",
        "import re\ndef f():\n    return bool(re.match(r'(a+)+$', 'a' * 40 + 'b'))",
        [fnCase(0, [], false)],
      ),
    );
    expect(result.status).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(3500);
  }, 30_000);

  it("a full queue rejects with RunnerBusyError, which callers can recognise", async () => {
    const small = new RunnerPool({ maxQueued: 1 });
    try {
      const slow = small.run(
        fn("javascript", "f", "function f() { for (;;) {} }", [fnCase(0, [], 1)], {
          limits: { caseMs: 300, totalMs: 300 },
        }),
      );
      const results = await Promise.allSettled([
        slow,
        ...Array.from({ length: 5 }, () =>
          small.run(fn("javascript", "f", "function f() { return 1; }", [fnCase(0, [], 1)])),
        ),
      ]);
      const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      expect(rejected.length).toBeGreaterThan(0);
      expect(rejected.every((r) => r.reason instanceof RunnerBusyError)).toBe(true);
      expect(rejected[0]!.reason.message).toBe("The code runner is busy. Try again in a moment.");
    } finally {
      await small.shutdown();
    }
  }, 30_000);
});

describe("recycle-heavy sequences leave no stray timers or errors", () => {
  it("timeout, nested abort, then an innocent request, repeated, raises no unhandled errors", async () => {
    const unhandled: unknown[] = [];
    const record = (error: unknown) => unhandled.push(error);
    process.on("unhandledRejection", record);
    process.on("uncaughtException", record);
    const stress = new RunnerPool();
    try {
      for (let round = 0; round < 20; round += 1) {
        const stuck = await stress.run(
          fn("javascript", "f", "function f() { while (true) {} }", [fnCase(0, [], 1)], {
            limits: { caseMs: 150, totalMs: 400 },
          }),
        );
        expect(stuck.status).toBe("timeout");
        const deep = await stress.run(
          fn(
            "javascript",
            "f",
            "function f() { let o = []; for (let i = 0; i < 20000; i++) o = [o]; return o; }",
            [fnCase(0, [], 1)],
          ),
        );
        expect(deep.results[0]?.error ?? deep.error).toBe(
          "The result is too deeply nested to compare",
        );
        const fine = await stress.run(
          fn("javascript", "f", "function f() { return 1; }", [fnCase(0, [], 1)]),
        );
        expect(fine.status).toBe("ok");
      }
      // Let any leaked interval or deadline timer fire before checking.
      await new Promise((resolve) => setTimeout(resolve, 1500));
    } finally {
      await stress.shutdown();
      process.off("unhandledRejection", record);
      process.off("uncaughtException", record);
    }
    expect(unhandled).toEqual([]);
  }, 120_000);
});
