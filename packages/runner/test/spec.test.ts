// The harness specification in docs/PROMPTS.md section 3e, one rule per test.
import { afterAll, describe, expect, it } from "vitest";
import type { CodeChallenge } from "contracts";
import { RunnerPool, challengeRunInput } from "../src/index.ts";
import { fn, fnCase, prog } from "./helpers.ts";

const pool = new RunnerPool();
afterAll(() => pool.shutdown());

describe("numbers", () => {
  it("compare with a 1e-9 relative tolerance; -0 equals 0", async () => {
    const js = await pool.run(
      fn("javascript", "f", "function f(x) { return x; }", [
        fnCase(0, [0.1 + 0.2], 0.3),
        fnCase(1, [1e12 + 1e-4], 1e12),
        fnCase(2, [1.001], 1),
        fnCase(3, [-0], 0),
      ]),
    );
    expect(js.results.map((r) => r.pass)).toEqual([true, true, false, true]);
    const py = await pool.run(
      fn("python", "f", "def f():\n    return 0.1 + 0.2", [fnCase(0, [], 0.3)]),
    );
    expect(py.results[0]?.pass).toBe(true);
  });
});

describe("result conversion", () => {
  const bad = async (language: "javascript" | "python", code: string) => {
    const result = await pool.run(fn(language, "f", code, [fnCase(0, [], 1)]));
    expect(result.status).toBe("ok");
    expect(result.results[0]?.pass).toBe(false);
    return result.results[0]?.error;
  };

  it("javascript rejects values that are not JSON", async () => {
    expect(await bad("javascript", "function f() {}")).toBe("returned undefined, not a JSON value");
    expect(await bad("javascript", "function f() { return () => 1; }")).toMatch(
      /not a JSON value/u,
    );
    expect(await bad("javascript", "function f() { return NaN; }")).toMatch(/NaN or Infinity/u);
    expect(await bad("javascript", "function f() { return { a: [Infinity] }; }")).toMatch(
      /NaN or Infinity/u,
    );
    expect(await bad("javascript", "function f() { return 10n; }")).toMatch(/BigInt/u);
    expect(await bad("javascript", "function f() { const a = []; a.push(a); return a; }")).toMatch(
      /TypeError/u,
    );
    expect(await bad("javascript", "function f() { return Promise.resolve(1); }")).toMatch(
      /Async/u,
    );
    expect(await bad("javascript", "async function f() { return 1; }")).toMatch(/Async/u);
  });

  it("python converts tuples, rejects sets, bytes, non-string keys, nan and coroutines", async () => {
    const tuple = await pool.run(
      fn("python", "f", "def f():\n    return (1, (2, 3))", [fnCase(0, [], [1, [2, 3]])]),
    );
    expect(tuple.results[0]?.pass).toBe(true);
    const none = await pool.run(
      fn("python", "f", "def f():\n    return None", [fnCase(0, [], null)]),
    );
    expect(none.results[0]?.pass).toBe(true);
    expect(await bad("python", "def f():\n    return {1, 2}")).toMatch(/set, not a JSON value/u);
    expect(await bad("python", "def f():\n    return b'x'")).toMatch(/bytes, not a JSON value/u);
    expect(await bad("python", "def f():\n    return {1: 'a'}")).toMatch(/non-string keys/u);
    expect(await bad("python", "def f():\n    return float('nan')")).toMatch(/NaN or Infinity/u);
    expect(await bad("python", "async def f():\n    return 1")).toMatch(/Async/u);
    expect(await bad("python", "def f():\n    return object()")).toMatch(
      /object, not a JSON value/u,
    );
  });
});

describe("entry lookup", () => {
  it("finds function declarations and const, let or var bound to functions", async () => {
    for (const code of [
      "function f() { return 1; }",
      "const f = () => 1;",
      "let f = function () { return 1; };",
      "var f = () => 1;",
    ]) {
      const result = await pool.run(fn("javascript", "f", code, [fnCase(0, [], 1)]));
      expect(result.results[0]?.pass, code).toBe(true);
    }
    const ts = await pool.run(
      fn("typescript", "f", "const f = (): number => 1;", [fnCase(0, [], 1)]),
    );
    expect(ts.results[0]?.pass).toBe(true);
  });

  it("distinguishes not defined from not a function", async () => {
    const js = await pool.run(fn("javascript", "f", "const f = 5;", [fnCase(0, [], 1)]));
    expect(js.error).toBe("entry 'f' is not a function");
    const missing = await pool.run(fn("javascript", "f", "const g = 1;", [fnCase(0, [], 1)]));
    expect(missing.error).toBe("entry 'f' is not defined");
    const py = await pool.run(fn("python", "f", "f = 5", [fnCase(0, [], 1)]));
    expect(py.error).toBe("entry 'f' is not a function");
    const pyMissing = await pool.run(fn("python", "f", "g = 1", [fnCase(0, [], 1)]));
    expect(pyMissing.error).toBe("entry 'f' is not defined");
  });
});

describe("fresh state per case", () => {
  it("javascript: module state does not leak between cases; it persists across calls within one", async () => {
    const code = "let total = 0;\nfunction add(n) { total += n; return total; }";
    const result = await pool.run(
      fn(
        "javascript",
        "add",
        code,
        [fnCase(0, [5], 5), fnCase(1, [5], 5), fnCase(2, [0], [5, 6], { calls: undefined })].slice(
          0,
          2,
        ),
      ),
    );
    expect(result.results.map((r) => r.pass)).toEqual([true, true]);
    const calls = await pool.run(
      fn("javascript", "makeAdder", "function makeAdder() { let t = 0; return (n) => (t += n); }", [
        fnCase(0, [], [1, 3, 6], { calls: [[1], [2], [3]] }),
      ]),
    );
    expect(calls.results[0]?.pass).toBe(true);
  });

  it("python: globals are rebuilt for every case", async () => {
    const code = "total = 0\ndef add(n):\n    global total\n    total += n\n    return total";
    const result = await pool.run(
      fn("python", "add", code, [fnCase(0, [5], 5), fnCase(1, [5], 5), fnCase(2, [2], 2)]),
    );
    expect(result.results.map((r) => r.pass)).toEqual([true, true, true]);
  });
});

describe("captured output", () => {
  it("javascript captures log, info and debug, not warn or error; formats arguments", async () => {
    const result = await pool.run(
      prog(
        "javascript",
        `console.log("a", 1, true, null, undefined, [1, "x"], { k: 2 });
         console.info("i"); console.debug("d"); console.warn("w"); console.error("e");`,
        ['a 1 true null undefined [1,"x"] {"k":2}', "i", "d"],
      ),
    );
    expect(result.results[0]).toMatchObject({ pass: true });
  });

  it("python captures print to stdout, not stderr", async () => {
    const result = await pool.run(
      prog("python", 'import sys\nprint("out")\nprint("err", file=sys.stderr)', ["out"]),
    );
    expect(result.results[0]).toMatchObject({ pass: true });
  });

  it("normalises both sides: trailing whitespace trimmed, trailing blank lines dropped", async () => {
    const result = await pool.run(
      prog("javascript", 'console.log("x  "); console.log(""); console.log("");', ["x", ""]),
    );
    expect(result.results[0]?.pass).toBe(true);
  });

  it("a stdout challenge has one example and one hidden test, both compared with the one run", async () => {
    const challenge = {
      language: "python",
      task: "write",
      mode: "stdout",
      entry: "",
      starter: "# print the numbers 1 to 3",
      solution: "for i in range(1, 4):\n    print(i)",
      examples: [{ name: "shape", args: [], expected: ["1", "2", "3"] }],
      tests: [{ name: "all", args: [], expected: ["1", "2", "3"] }],
    } as unknown as CodeChallenge;
    const solved = await pool.run(challengeRunInput(challenge, challenge.solution, "all"));
    expect(solved.results.map((r) => r.pass)).toEqual([true, true]);
    const starter = await pool.run(challengeRunInput(challenge, challenge.starter, "tests"));
    expect(starter.results[0]?.pass).toBe(false);
  });
});

describe("challengeRunInput", () => {
  const challenge = {
    language: "javascript",
    task: "write",
    mode: "function",
    entry: "makeCounter",
    starter: "function makeCounter() {}",
    solution: "function makeCounter() { let n = 0; return () => ++n; }",
    examples: [{ name: "counts", args: [], calls: [[], []], expected: [1, 2] }],
    tests: [
      { name: "independent", args: [], calls: [[], []], expected: [1, 2] },
      { name: "wrong on purpose", args: [], calls: [[]], expected: [9] },
    ],
  } as unknown as CodeChallenge;

  it("numbers examples then tests, and marks only examples visible", () => {
    const input = challengeRunInput(challenge, "x", "all");
    expect(input.cases.map((c) => [c.index, c.visible])).toEqual([
      [0, true],
      [1, false],
      [2, false],
    ]);
  });

  it("runs the reference solution through the sandbox exactly as the learner is graded", async () => {
    const examples = await pool.run(challengeRunInput(challenge, challenge.solution, "examples"));
    expect(examples.results.every((r) => r.pass)).toBe(true);
    const tests = await pool.run(
      challengeRunInput(challenge, challenge.solution, "tests", "first_failure"),
    );
    expect(tests.results.map((r) => r.pass)).toEqual([true, false]);
    expect(tests.results[1]).toMatchObject({ expected: [9], got: [1] });
    const starter = await pool.run(challengeRunInput(challenge, challenge.starter, "all"));
    expect(starter.results.every((r) => r.pass)).toBe(false);
  });
});
