// Resource limits, pool behaviour and recovery. Real child processes and real kills.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { RunnerPool } from "../src/index.ts";
import { fn, fnCase, prog } from "./helpers.ts";

const execFileAsync = promisify(execFile);
const pool = new RunnerPool();
afterAll(() => pool.shutdown());

const timed = async <T>(work: Promise<T>): Promise<{ value: T; ms: number }> => {
  const start = Date.now();
  const value = await work;
  return { value, ms: Date.now() - start };
};
const okAfter = async (language: "javascript" | "python") => {
  const code = language === "python" ? "def f():\n    return 1" : "function f() { return 1; }";
  const result = await pool.run(fn(language, "f", code, [fnCase(0, [], 1)]));
  expect(result.status).toBe("ok");
  expect(result.results[0]?.pass).toBe(true);
};

describe("time limits", () => {
  it("javascript: an infinite loop is interrupted near the per-test budget", async () => {
    const { value, ms } = await timed(
      pool.run(fn("javascript", "f", "function f() { while (true) {} }", [fnCase(0, [], 1)])),
    );
    expect(value.status).toBe("timeout");
    expect(value.results[0]).toMatchObject({ pass: false, error: "Stopped: it ran too long" });
    expect(ms).toBeGreaterThan(1_800);
    expect(ms).toBeLessThan(4_000);
    await okAfter("javascript");
  });

  it("javascript: a loop at the top level of the program is stopped too", async () => {
    const result = await pool.run(prog("javascript", "for (;;) {}", []));
    expect(result.status).toBe("timeout");
  });

  it("python: an infinite loop is stopped near the per-test budget", async () => {
    const { value, ms } = await timed(
      pool.run(fn("python", "f", "def f():\n    while True:\n        pass", [fnCase(0, [], 1)])),
    );
    expect(value.status).toBe("timeout");
    expect(ms).toBeGreaterThan(1_800);
    expect(ms).toBeLessThan(4_500);
    await okAfter("python");
  });

  it("python: a loop that switches off the trace hook is killed at the hard deadline and replaced", async () => {
    const code = "import sys\ndef f():\n    sys.settrace(None)\n    while True:\n        pass";
    const { value, ms } = await timed(
      pool.run(
        fn("python", "f", code, [fnCase(0, [], 1)], { limits: { caseMs: 500, totalMs: 1_200 } }),
      ),
    );
    expect(value.status).toBe("timeout");
    expect(ms).toBeLessThan(5_000);
    await okAfter("python");
  });

  it("the total budget bounds many slow cases", async () => {
    const slow =
      "function f() { const end = Date.now() + 1500; while (Date.now() < end) {} return 1; }";
    const cases = [0, 1, 2, 3, 4, 5].map((i) => fnCase(i, [], 1));
    const { value, ms } = await timed(pool.run(fn("javascript", "f", slow, cases)));
    expect(value.status).toBe("timeout");
    expect(ms).toBeLessThan(8_500);
    expect(value.results.length).toBe(6);
  });
});

describe("memory limits", () => {
  it("javascript: a memory bomb stops at the VM limit", async () => {
    const code = "function f() { const a = []; while (true) a.push(new Array(1e6).fill(1)); }";
    const { value, ms } = await timed(pool.run(fn("javascript", "f", code, [fnCase(0, [], 1)])));
    expect(value.status).toBe("memory");
    expect(ms).toBeLessThan(6_000);
    await okAfter("javascript");
  });

  it("javascript: a string doubling bomb fails the test without hurting the runner", async () => {
    const code = 'function f() { let s = "x"; while (true) s += s; }';
    const value = await pool.run(fn("javascript", "f", code, [fnCase(0, [], 1)]));
    // QuickJS refuses the string first ("Invalid string length"), as an ordinary error.
    expect(["ok", "memory", "timeout"]).toContain(value.status);
    expect(value.results[0]?.pass).toBe(false);
    await okAfter("javascript");
  });

  it("python: a memory bomb is stopped (MemoryError or the resident-memory watchdog)", async () => {
    const code =
      "def f():\n    chunks = []\n    while True:\n        chunks.append(bytearray(200 * 1024 * 1024))";
    const { value, ms } = await timed(pool.run(fn("python", "f", code, [fnCase(0, [], 1)])));
    expect(value.status).toBe("memory");
    expect(ms).toBeLessThan(15_000);
    await okAfter("python");
  });
});

describe("output limits", () => {
  it("javascript: an output flood is capped and reported", async () => {
    const result = await pool.run(
      prog("javascript", 'while (true) console.log("x".repeat(500));', []),
    );
    expect(result.status).toBe("too_much_output");
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(10 * 1024);
    await okAfter("javascript");
  });

  it("python: an output flood is capped and reported", async () => {
    const result = await pool.run(prog("python", 'while True:\n    print("x" * 500)', []));
    expect(result.status).toBe("too_much_output");
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(10 * 1024);
    await okAfter("python");
  });

  it("an oversized return value is refused, not shipped to the parent", async () => {
    const js = await pool.run(
      fn("javascript", "f", 'function f() { return "x".repeat(300000); }', [fnCase(0, [], 1)]),
    );
    expect(js.results[0]?.error).toBe("The result is too large to compare");
    const py = await pool.run(
      fn("python", "f", 'def f():\n    return "x" * 300000', [fnCase(0, [], 1)]),
    );
    expect(py.results[0]?.error).toBe("The result is too large to compare");
  });
});

describe("other limits", () => {
  it("deep recursion is an ordinary error, not a crash", async () => {
    const js = await pool.run(
      fn("javascript", "f", "function f(n) { return f(n + 1) + 1; }", [fnCase(0, [0], 1)]),
    );
    expect(js.status).toBe("ok");
    expect(js.results[0]?.error).toMatch(/stack overflow|too much recursion/iu);
    const py = await pool.run(
      fn("python", "f", "def f(n):\n    return f(n + 1) + 1", [fnCase(0, [0], 1)]),
    );
    expect(py.status).toBe("ok");
    expect(py.results[0]?.error).toMatch(/^RecursionError/u);
  });

  it("refuses code over the size limit and oversized requests without starting anything", async () => {
    const big = "x".repeat(20 * 1024 + 1);
    const result = await pool.run(fn("javascript", "f", big, [fnCase(0, [], 1)]));
    expect(result.status).toBe("error");
    expect(result.error).toMatch(/longer than/u);
    const huge = await pool.run(
      fn("javascript", "f", "function f(x) { return x; }", [fnCase(0, ["y".repeat(300_000)], 1)]),
    );
    expect(huge.status).toBe("error");
    expect(huge.error).toBe("The test data is too large");
  });

  it("refuses requests with no cases or too many", async () => {
    expect((await pool.run(fn("javascript", "f", "function f(){}", []))).status).toBe("error");
    const many = Array.from({ length: 51 }, (_, i) => fnCase(i, [], 1));
    expect((await pool.run(fn("javascript", "f", "function f(){}", many))).status).toBe("error");
  });
});

describe("pool behaviour", () => {
  it("queues concurrent requests per language and answers them in order", async () => {
    const order: number[] = [];
    const runs = [1, 2, 3, 4].map((n) =>
      pool
        .run(fn("python", "f", `def f():\n    return ${n}`, [fnCase(0, [], n)]))
        .then((result) => {
          order.push(n);
          return result;
        }),
    );
    const results = await Promise.all(runs);
    expect(order).toEqual([1, 2, 3, 4]);
    expect(results.every((r) => r.results[0]?.pass)).toBe(true);
  });

  it("runs different languages side by side", async () => {
    const [js, py] = await Promise.all([
      pool.run(fn("javascript", "f", "function f() { return 1; }", [fnCase(0, [], 1)])),
      pool.run(fn("python", "f", "def f():\n    return 1", [fnCase(0, [], 1)])),
    ]);
    expect(js.results[0]?.pass && py.results[0]?.pass).toBe(true);
  });

  it("rejects a flood beyond the queue limit instead of growing without bound", async () => {
    const small = new RunnerPool({ maxQueued: 2 });
    try {
      const slow =
        "function f() { const end = Date.now() + 300; while (Date.now() < end) {} return 1; }";
      const outcomes = await Promise.allSettled(
        Array.from({ length: 8 }, () => small.run(fn("javascript", "f", slow, [fnCase(0, [], 1)]))),
      );
      expect(outcomes.filter((o) => o.status === "rejected").length).toBeGreaterThan(0);
      expect(outcomes.filter((o) => o.status === "fulfilled").length).toBeGreaterThan(0);
    } finally {
      await small.shutdown();
    }
  });

  it("Python state never survives into the next request (the child is replaced every time)", async () => {
    const recycling = new RunnerPool();
    try {
      const mark = "import builtins\nbuiltins.lw_marker = 1\ndef f():\n    return 1";
      const read = "import builtins\ndef f():\n    return getattr(builtins, 'lw_marker', 0)";
      await recycling.run(fn("python", "f", mark, [fnCase(0, [], 1)]));
      const next = await recycling.run(fn("python", "f", read, [fnCase(0, [], 0)]));
      expect(next.results[0]?.got).toBe(0);
    } finally {
      await recycling.shutdown();
    }
  });

  it("recycles a JavaScript child after maxRunsPerChild runs", async () => {
    const recycling = new RunnerPool({ maxRunsPerChild: 2 });
    try {
      const pids = new Set<number>();
      const before = async () => {
        const { stdout } = await execFileAsync("pgrep", ["-f", "runner/src/child.ts javascript"]);
        for (const pid of stdout.split("\n").filter(Boolean)) pids.add(Number(pid));
      };
      const run = () =>
        recycling.run(fn("javascript", "f", "function f() { return 1; }", [fnCase(0, [], 1)]));
      await run();
      await before();
      await run();
      await run();
      await new Promise((r) => setTimeout(r, 500));
      await before();
      expect(pids.size).toBeGreaterThan(1);
    } finally {
      await recycling.shutdown();
    }
  });

  it("shutdown kills every child process and later runs are refused", async () => {
    const closing = new RunnerPool();
    await Promise.all([
      closing.run(fn("javascript", "f", "function f() { return 1; }", [fnCase(0, [], 1)])),
      closing.run(fn("python", "f", "def f():\n    return 1", [fnCase(0, [], 1)])),
    ]);
    const children = async () => {
      const { stdout } = await execFileAsync("ps", ["-axo", "pid=,command="]);
      return stdout
        .split("\n")
        .filter((line) => line.includes("--permission") && line.includes("runner/src/child.ts"));
    };
    // Other pools in this file keep their own children, so count the difference.
    const before = (await children()).length;
    await closing.shutdown();
    const after = (await children()).length;
    expect(before - after).toBe(2);
    await expect(
      closing.run(fn("javascript", "f", "function f(){}", [fnCase(0, [], 1)])),
    ).rejects.toThrow(/shut down/u);
  });
});
