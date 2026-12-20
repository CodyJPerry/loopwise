// Pass/fail, modes, reveal rules and clean error reporting, in all three languages.
// These start real sandbox children; nothing here calls an LLM.
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { RunnerPool } from "../src/index.ts";
import { fn, fnCase, prog, stdoutCase } from "./helpers.ts";

const pool = new RunnerPool();
afterAll(() => pool.shutdown());

const repoRoot = path.resolve(import.meta.dirname, "../../..");
function expectNoHostDetails(text: string | undefined): void {
  expect(text).toBeDefined();
  for (const forbidden of [repoRoot, "/Users", "node_modules", "child.ts", ".pnpm"]) {
    expect(text).not.toContain(forbidden);
  }
}

describe("function mode", () => {
  const add = {
    javascript: "function add(a, b) { return a + b; }",
    typescript: "function add(a: number, b: number): number { return a + b; }",
    python: "def add(a, b):\n    return a + b",
  } as const;

  for (const language of ["javascript", "typescript", "python"] as const) {
    it(`${language}: passes and fails against expected values`, async () => {
      const result = await pool.run(
        fn(language, "add", add[language], [fnCase(0, [1, 2], 3), fnCase(1, [2, 2], 5)]),
      );
      expect(result.status).toBe("ok");
      expect(result.results.map((r) => r.pass)).toEqual([true, false]);
      expect(result.results[1]).toMatchObject({ visible: true, expected: 5, got: 4 });
    });
  }

  it("javascript: deep-equals objects and arrays regardless of key order", async () => {
    const result = await pool.run(
      fn("javascript", "f", "function f() { return { b: [1, { c: 2 }], a: null }; }", [
        fnCase(0, [], { a: null, b: [1, { c: 2 }] }),
        fnCase(1, [], { a: null, b: [1, { c: 3 }] }),
      ]),
    );
    expect(result.results.map((r) => r.pass)).toEqual([true, false]);
  });

  it("javascript: calls mode drives a factory (closure counters stay independent)", async () => {
    const code = "function makeCounter() { let n = 0; return () => ++n; }";
    const result = await pool.run(
      fn("javascript", "makeCounter", code, [
        fnCase(0, [], [1, 2, 3], { calls: [[], [], []] }),
        fnCase(1, [], [1, 1], { calls: [[], []] }),
      ]),
    );
    expect(result.results.map((r) => r.pass)).toEqual([true, false]);
  });

  it("typescript: strips types, enums-free generics and interfaces run", async () => {
    const code = `interface Box<T> { value: T }
function make<T>(value: T): () => Box<T> { return (): Box<T> => ({ value }); }`;
    const result = await pool.run(
      fn("typescript", "make", code, [fnCase(0, [7], [{ value: 7 }], { calls: [[]] })]),
    );
    expect(result.results[0]?.pass).toBe(true);
  });

  it("python: calls mode, closures, tuples become lists, dicts compare by value", async () => {
    const code = `def make_counter():
    n = 0
    def inc():
        nonlocal n
        n += 1
        return n
    return inc

def pair():
    return (1, {"b": 2, "a": [3]})
`;
    const counter = await pool.run(
      fn("python", "make_counter", code, [fnCase(0, [], [1, 2, 3], { calls: [[], [], []] })]),
    );
    expect(counter.results[0]?.pass).toBe(true);
    const tuple = await pool.run(
      fn("python", "pair", code, [fnCase(0, [], [1, { a: [3], b: 2 }])]),
    );
    expect(tuple.results[0]?.pass).toBe(true);
  });
});

describe("stdout mode", () => {
  it("javascript: captures console output, trims trailing whitespace", async () => {
    const result = await pool.run(
      prog("javascript", 'console.log("hi  "); console.log(1 + 1); console.info({ a: 1 });', [
        "hi",
        "2",
        '{"a":1}',
      ]),
    );
    expect(result.status).toBe("ok");
    expect(result.results[0]?.pass).toBe(true);
  });

  it("typescript and python programs compare printed lines", async () => {
    const ts = await pool.run(
      prog(
        "typescript",
        "const n: number = 3;\nfor (let i = 0; i < n; i++) console.log(`row ${i}`);",
        ["row 0", "row 1", "row 2"],
      ),
    );
    expect(ts.results[0]?.pass).toBe(true);
    const py = await pool.run(
      prog("python", 'for i in range(2):\n    print("row", i)', ["row 0", "row 1"]),
    );
    expect(py.results[0]?.pass).toBe(true);
    const wrong = await pool.run(prog("python", 'print("a")', ["b"]));
    expect(wrong.results[0]).toMatchObject({ pass: false, got: ["a"], expected: ["b"] });
  });

  it.each([
    ["javascript", 'console.log("before");\nthrow new Error("boom");'],
    ["typescript", 'console.log("before");\nthrow new Error("boom");'],
    ["python", 'print("before")\nraise ValueError("boom")'],
  ] as const)(
    "%s: an uncaught exception after printing the expected lines is a failure, not a pass",
    async (language, code) => {
      const result = await pool.run(prog(language, code, ["before"]));
      expect(result.status).toBe("error");
      expect(result.error).toMatch(/boom/);
      expect(result.results[0]?.pass).toBe(false);
      expect(result.results[0]?.error).toMatch(/boom/);
      // What it printed first is kept, for the learner's feedback.
      expect(result.stdout.split("\n")).toContain("before");
      // The pool still serves the next request.
      const next = await pool.run(prog("javascript", 'console.log("ok")', ["ok"]));
      expect(next.results[0]?.pass).toBe(true);
    },
  );

  it.each([
    ["sys.exit(0)", "sys.exit(0)", true],
    ["sys.exit()", "sys.exit()", true],
    ["sys.exit(1)", "sys.exit(1)", false],
    ["sys.exit('bad')", "sys.exit('bad')", false],
  ] as const)("python: %s after printing", async (_name, call, clean) => {
    const result = await pool.run(
      prog("python", `import sys\nprint("before")\n${call}`, ["before"]),
    );
    expect(result.stdout.split("\n")).toContain("before");
    if (clean) {
      expect(result.status).toBe("ok");
      expect(result.results[0]?.pass).toBe(true);
    } else {
      expect(result.status).toBe("error");
      expect(result.results[0]?.pass).toBe(false);
    }
  });

  it("every case sees the same single run of the program", async () => {
    const result = await pool.run({
      language: "javascript",
      mode: "stdout",
      code: 'console.log("x")',
      cases: [stdoutCase(0, ["x"]), stdoutCase(1, ["y"], false)],
    });
    expect(result.results.map((r) => r.pass)).toEqual([true, false]);
  });
});

describe("what is revealed", () => {
  const code = "function f(n) { return n; }";
  const cases = [
    fnCase(0, [1], 1),
    fnCase(1, [2], 99, { visible: false }),
    fnCase(2, [3], 98, { visible: false }),
  ];

  it("by default shows expected and got for visible cases only", async () => {
    const result = await pool.run(fn("javascript", "f", code, cases));
    expect(result.results[0]).toMatchObject({ pass: true, expected: 1, got: 1 });
    for (const hidden of result.results.slice(1)) {
      expect(hidden.pass).toBe(false);
      expect(hidden).not.toHaveProperty("expected");
      expect(hidden).not.toHaveProperty("got");
    }
  });

  it("first_failure adds details for the first failing hidden case only", async () => {
    const result = await pool.run(fn("javascript", "f", code, cases, { reveal: "first_failure" }));
    expect(result.results[1]).toMatchObject({ expected: 99, got: 2 });
    expect(result.results[2]).not.toHaveProperty("expected");
    expect(JSON.stringify(result)).not.toContain("98");
  });

  it("none reveals nothing, not even for visible cases", async () => {
    const result = await pool.run(fn("javascript", "f", code, cases, { reveal: "none" }));
    expect(JSON.stringify(result.results)).not.toMatch(/expected|got/u);
  });

  it("never sends expected values to the sandbox", async () => {
    // The guest cannot see them, so it cannot look them up: a function reading all inputs finds only args.
    const result = await pool.run(
      fn("javascript", "f", "function f() { return JSON.stringify(arguments); }", [
        fnCase(0, [], "SECRET_EXPECTED", { visible: false }),
      ]),
    );
    expect(result.results[0]?.pass).toBe(false);
    expect(JSON.stringify(result)).not.toContain("SECRET_EXPECTED");
  });
});

describe("errors are reported on one line with no host paths", () => {
  it("javascript: thrown errors, missing entry, syntax errors", async () => {
    const thrown = await pool.run(
      fn("javascript", "f", 'function f() { throw new TypeError("boom"); }', [fnCase(0, [], 1)]),
    );
    expect(thrown.results[0]?.error).toBe("TypeError: boom");
    expect(thrown.status).toBe("ok");

    const missing = await pool.run(fn("javascript", "nope", "function f() {}", [fnCase(0, [], 1)]));
    expect(missing.status).toBe("error");
    expect(missing.error).toBe("entry 'nope' is not defined");

    const syntax = await pool.run(fn("javascript", "f", "function f( {", [fnCase(0, [], 1)]));
    expect(syntax.status).toBe("error");
    expect(syntax.error).toMatch(/^SyntaxError/u);
    expectNoHostDetails(syntax.error);
    expect(syntax.error?.includes("\n")).toBe(false);
  });

  it("typescript: syntax errors from the transpiler", async () => {
    const result = await pool.run(
      fn("typescript", "f", "function f(: number {", [fnCase(0, [], 1)]),
    );
    expect(result.status).toBe("error");
    expect(result.error).toMatch(/SyntaxError/u);
    expectNoHostDetails(result.error);
  });

  it("python: syntax errors, runtime errors with a line number, non-serializable results", async () => {
    const syntax = await pool.run(fn("python", "f", "def f(:\n    pass", [fnCase(0, [], 1)]));
    expect(syntax.status).toBe("error");
    expect(syntax.error).toMatch(/^SyntaxError/u);
    expectNoHostDetails(syntax.error);

    const runtime = await pool.run(
      fn("python", "f", "def f():\n    return 1 / 0", [fnCase(0, [], 1)]),
    );
    expect(runtime.results[0]?.error).toBe("ZeroDivisionError: division by zero (line 2)");
    expectNoHostDetails(runtime.results[0]?.error);

    const set = await pool.run(
      fn("python", "f", "def f():\n    return {1, 2}", [fnCase(0, [], 1)]),
    );
    expect(set.results[0]?.error).toContain("not a JSON value");

    const missing = await pool.run(fn("python", "nope", "def f(): pass", [fnCase(0, [], 1)]));
    expect(missing.error).toBe("entry 'nope' is not defined");
  });

  it("a failing case does not stop the other cases", async () => {
    const result = await pool.run(
      fn("javascript", "f", "function f(n) { if (n === 2) throw new Error('two'); return n; }", [
        fnCase(0, [1], 1),
        fnCase(1, [2], 2),
        fnCase(2, [3], 3),
      ]),
    );
    expect(result.results.map((r) => r.pass)).toEqual([true, false, true]);
    expect(result.results[1]?.error).toBe("Error: two");
  });
});
