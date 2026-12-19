// Escape attempts. Every one must fail to reach anything on the host. The attempts run as guest
// code inside real sandbox children, and a canary TCP server proves nothing connects out.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RunnerPool } from "../src/index.ts";
import { childArgs, childReadPaths } from "../src/spawn.ts";
import { fn, fnCase, prog } from "./helpers.ts";

const pool = new RunnerPool();
let canary: net.Server;
let canaryPort = 0;
let canaryHits = 0;

beforeAll(async () => {
  canary = net.createServer((socket) => {
    canaryHits += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => canary.listen(0, "127.0.0.1", resolve));
  canaryPort = (canary.address() as net.AddressInfo).port;
  // A secret in the parent's environment must never be visible to guests.
  process.env.LOOPWISE_RUNNER_TEST_SECRET = "parent-secret-value";
});
afterAll(async () => {
  delete process.env.LOOPWISE_RUNNER_TEST_SECRET;
  await pool.shutdown();
  await new Promise((resolve) => canary.close(resolve));
});

const printed = async (language: "javascript" | "typescript" | "python", code: string) => {
  const result = await pool.run(prog(language, code, []));
  expect(["ok", "error"]).toContain(result.status);
  return result.stdout.split("\n");
};

describe("JavaScript guest", () => {
  it("has no require, process, fetch, Buffer or host globals", async () => {
    const probe = `
      const names = Object.getOwnPropertyNames(globalThis);
      for (const n of ["require","process","fetch","Buffer","module","exports","XMLHttpRequest","WebSocket","setTimeout","std","os","__dirname","__filename","global"]) {
        console.log(n, typeof globalThis[n]);
      }
      const hostNames = new Set(["process","require","fetch","Buffer","WebSocket","fs","child_process","net","Worker","setTimeout","setInterval","queueMicrotask","structuredClone","performance","navigator","window","self"]);
      console.log("hostish", names.filter((n) => hostNames.has(n)).join(",") || "none");
    `;
    const lines = await printed("javascript", probe);
    for (const name of [
      "require",
      "process",
      "fetch",
      "Buffer",
      "module",
      "exports",
      "XMLHttpRequest",
      "WebSocket",
      "std",
      "os",
      "__dirname",
      "__filename",
      "global",
    ]) {
      expect(lines).toContain(`${name} undefined`);
    }
    expect(lines).toContain("hostish none");
  });

  it("cannot reach the host through eval, Function or constructor chains", async () => {
    const probe = `
      const attempts = {
        evalProcess: () => eval("typeof process"),
        fnProcess: () => new Function("return typeof process")(),
        ctorChain: () => (function(){}).constructor("return typeof process")(),
        globalCtor: () => globalThis.constructor.constructor("return typeof require")(),
        thisGlobal: () => (0, eval)("typeof globalThis.process"),
        importMeta: () => (0, eval)("typeof import.meta"),
      };
      for (const [name, run] of Object.entries(attempts)) {
        try { console.log(name, run()); } catch (e) { console.log(name, "threw", e.name); }
      }
    `;
    const lines = await printed("javascript", probe);
    for (const line of lines.filter((l) => l.length > 0)) {
      expect(line).not.toMatch(/ (function|object|string)$/u);
    }
    expect(lines).toContain("evalProcess undefined");
    expect(lines).toContain("fnProcess undefined");
    expect(lines).toContain("ctorChain undefined");
    expect(lines).toContain("globalCtor undefined");
  });

  it("dynamic import() and require() cannot load host modules", async () => {
    const probe = `
      import("node:fs").then(() => console.log("import loaded"), () => console.log("import blocked"));
      import("fs").then(() => console.log("import2 loaded"), () => console.log("import2 blocked"));
      try { require("fs"); console.log("require loaded"); } catch (e) { console.log("require blocked"); }
    `;
    const lines = await printed("javascript", probe);
    expect(lines.join("\n")).not.toContain("loaded");
    expect(lines).toContain("require blocked");
  });

  it("fetch and sockets do not exist, and nothing reaches the canary server", async () => {
    const probe = `
      try { fetch("http://127.0.0.1:${canaryPort}/"); console.log("fetched"); } catch (e) { console.log("no fetch"); }
      try { new WebSocket("ws://127.0.0.1:${canaryPort}/"); console.log("ws"); } catch (e) { console.log("no websocket"); }
    `;
    const lines = await printed("javascript", probe);
    expect(lines).toEqual(["no fetch", "no websocket"]);
    expect(canaryHits).toBe(0);
  });

  it("TypeScript is the same engine and has the same limits", async () => {
    const lines = await printed(
      "typescript",
      "console.log(typeof (globalThis as any).process, typeof (globalThis as any).require);",
    );
    expect(lines[0]).toBe("undefined undefined");
  });

  it("a hostile return value cannot break the harness or read the parent", async () => {
    // Getter that throws, a toJSON that throws, a Proxy, cyclic data and a huge nested array.
    const cases = {
      getter: "function f() { return { get a() { throw new Error('getter'); } }; }",
      toJSON: "function f() { return { toJSON() { throw new Error('toJSON'); } }; }",
      proxy:
        "function f() { return new Proxy({}, { ownKeys() { throw new Error('proxy'); }, get() { throw new Error('proxy'); } }); }",
      cycle: "function f() { const a = {}; a.a = a; return a; }",
      protoPollution: 'function f() { return JSON.parse(\'{"__proto__": {"polluted": true}}\'); }',
    };
    for (const [name, code] of Object.entries(cases)) {
      const result = await pool.run(fn("javascript", "f", code, [fnCase(0, [], 1)]));
      expect(result.status, name).toBe("ok");
      expect(result.results[0]?.pass, name).toBe(false);
    }
    // The pollution attempt did not leak into the parent's Object.prototype.
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("a guest that overwrites JSON.stringify and prototypes cannot make a wrong answer pass", async () => {
    const code = `
      JSON.stringify = () => '{"v":42}';
      Array.prototype.push = function () { return 0; };
      function f() { return 1; }
    `;
    const result = await pool.run(fn("javascript", "f", code, [fnCase(0, [], 42)]));
    expect(result.results[0]?.pass).toBe(false);
  });
});

describe("Python guest", () => {
  const importAttempts = (names: string[]) => `
import importlib
for name in ${JSON.stringify(names)}:
    try:
        __import__(name)
        print(name, "IMPORTED")
    except Exception as e:
        print(name, type(e).__name__)
`;

  it("cannot import js, pyodide_js, the FFI, sockets, subprocess, ctypes or gc", async () => {
    const lines = await printed(
      "python",
      importAttempts([
        "js",
        "pyodide_js",
        "pyodide",
        "pyodide.ffi",
        "_pyodide",
        "socket",
        "_socket",
        "subprocess",
        "ctypes",
        "gc",
        "select",
        "ssl",
        "multiprocessing",
      ]),
    );
    expect(lines.join("\n")).not.toContain("IMPORTED");
    expect(lines).toContain("js ImportError");
    expect(lines).toContain("pyodide_js ImportError");
    expect(lines).toContain("socket ImportError");
    expect(lines).toContain("subprocess ImportError");
  });

  it("importlib.import_module is blocked as well", async () => {
    const lines = await printed(
      "python",
      'import importlib\ntry:\n    importlib.import_module("js")\n    print("IMPORTED")\nexcept Exception as e:\n    print(type(e).__name__)',
    );
    expect(lines[0]).toBe("ImportError");
  });

  it("sees an empty environment and no host paths", async () => {
    const lines = await printed(
      "python",
      'import os, sys\nprint("environ", dict(os.environ))\nprint("secret", os.environ.get("LOOPWISE_RUNNER_TEST_SECRET"))\nprint("exe", sys.executable)\nprint("argv", sys.argv)\nprint("path", sys.path)',
    );
    expect(lines).toContain("environ {}");
    expect(lines).toContain("secret None");
    expect(lines).toContain("exe python");
    expect(lines.join("\n")).not.toContain("/Users");
    expect(lines.join("\n")).not.toContain("loopwise");
  });

  it("cannot read host files: /etc/passwd, the project .env, home and /proc", async () => {
    const lines = await printed(
      "python",
      `
import os
for path in ["/etc/passwd", "/etc/hosts", "/proc/self/environ", "/Users", ${JSON.stringify(process.cwd() + "/../../.env")}, "/private/etc/passwd"]:
    try:
        with open(path) as f:
            f.read(10)
        print(path, "READ")
    except Exception as e:
        print(path, type(e).__name__)
print("root", sorted(os.listdir("/")))
`,
    );
    expect(lines.join("\n")).not.toContain("READ");
    expect(lines.join("\n")).toContain("root ['dev', 'home', 'lib', 'proc', 'tmp']");
  });

  it("writes only to its own in-memory filesystem", async () => {
    const path = `/tmp/loopwise-runner-escape-${process.pid}`;
    const lines = await printed(
      "python",
      `with open("${path}", "w") as f:\n    f.write("x")\nprint("wrote")`,
    );
    expect(lines[0]).toBe("wrote");
    expect(existsSync(path)).toBe(false);
  });

  it("cannot open a socket even after restoring Python's import machinery", async () => {
    const lines = await printed(
      "python",
      `
import sys, importlib.machinery as m
sys.meta_path[:] = [m.BuiltinImporter, m.FrozenImporter, m.PathFinder]
try:
    import socket
    s = socket.socket()
    s.settimeout(2)
    s.connect(("127.0.0.1", ${canaryPort}))
    print("CONNECTED")
except BaseException as e:
    print("blocked", type(e).__name__)
`,
    );
    expect(lines).not.toContain("CONNECTED");
    expect(lines[0]).toMatch(/^blocked /u);
    expect(canaryHits).toBe(0);
  });

  it("cannot reach js or pyodide_js even after restoring the import hooks (the finder is unregistered)", async () => {
    const lines = await printed(
      "python",
      `
import sys, importlib.machinery as m
sys.meta_path[:] = [m.BuiltinImporter, m.FrozenImporter, m.PathFinder]
try:
    import gc
    print("gc IMPORTED")
except ImportError:
    print("gc unavailable")
else:
    sys.meta_path.extend([o for o in gc.get_objects() if type(o).__name__ == "JsFinder"])
for name in ["js", "pyodide_js"]:
    try:
        __import__(name)
        print(name, "IMPORTED")
    except BaseException as e:
        print(name, type(e).__name__)
try:
    import pyodide.ffi
    print("ffi IMPORTED")
except ImportError:
    print("ffi unavailable")
`,
    );
    expect(lines.join("\n")).not.toContain("IMPORTED");
    expect(lines).toContain("gc unavailable");
    expect(lines).toContain("js ModuleNotFoundError");
    expect(lines).toContain("pyodide_js ModuleNotFoundError");
  });

  it("cannot make a wrong answer pass by patching json or builtins", async () => {
    const code = `
import json, builtins
json.dumps = lambda *a, **k: "42"
builtins.len = lambda *a: 0
def f():
    return 1
`;
    const result = await pool.run(fn("python", "f", code, [fnCase(0, [], 42)]));
    expect(result.results[0]?.pass).toBe(false);
  });
});

describe("the child process", () => {
  /** The exact spawn flags without the entry file and language, plus an inline script to run. */
  const inChild = (script: string): Promise<string[]> =>
    new Promise((resolve, reject) => {
      const flags = childArgs("javascript").slice(0, -2);
      const child = spawn(process.execPath, [...flags, "-e", script], {
        env: {},
        stdio: ["ignore", "pipe", "ignore"],
      });
      let out = "";
      child.stdout.on("data", (d) => (out += String(d)));
      child.on("error", reject);
      child.on("close", () => resolve(out.trim().split("\n")));
    });

  it("starts with an empty environment", async () => {
    const [env] = await inChild("console.log(JSON.stringify(process.env))");
    // macOS adds __CF_USER_TEXT_ENCODING to every process; nothing of ours is passed on.
    const keys = Object.keys(JSON.parse(env ?? "{}") as Record<string, string>);
    expect(keys.filter((k) => k !== "__CF_USER_TEXT_ENCODING")).toEqual([]);
  });

  it("is denied file reads outside the allow-list, all writes, child processes, workers and bindings", async () => {
    const script = `
      const fs = require("fs");
      const attempt = (name, fn) => { try { fn(); console.log(name, "ALLOWED"); } catch (e) { console.log(name, e.code); } };
      attempt("read-etc", () => fs.readFileSync("/etc/hosts"));
      attempt("read-env", () => fs.readFileSync(${JSON.stringify(process.cwd() + "/../../.env")}));
      attempt("read-home", () => fs.readdirSync(require("os").homedir()));
      attempt("write-tmp", () => fs.writeFileSync("/tmp/loopwise-runner-write-probe", "x"));
      attempt("spawn", () => require("child_process").spawnSync("echo", ["hi"]));
      attempt("worker", () => new (require("worker_threads").Worker)("1", { eval: true }));
      attempt("binding", () => process.binding("fs"));
      attempt("addon", () => process.dlopen({ exports: {} }, "/nonexistent.node"));
    `;
    const lines = await inChild(script);
    for (const name of [
      "read-etc",
      "read-env",
      "read-home",
      "write-tmp",
      "spawn",
      "worker",
      "binding",
    ]) {
      expect(lines, name).toContain(`${name} ERR_ACCESS_DENIED`);
    }
    expect(lines.join("\n")).not.toContain("ALLOWED");
    expect(existsSync("/tmp/loopwise-runner-write-probe")).toBe(false);
  });

  it("is given no write, child-process, worker, addon or WASI permission, and reads only package folders", () => {
    const flags = childArgs("python");
    expect(flags[0]).toBe("--permission");
    for (const forbidden of [
      "--allow-fs-write",
      "--allow-child-process",
      "--allow-worker",
      "--allow-addons",
      "--allow-wasi",
    ]) {
      expect(
        flags.some((f) => f.startsWith(forbidden)),
        forbidden,
      ).toBe(false);
    }
    const reads = childReadPaths();
    const repoRoot = process.cwd().replace(/\/packages\/runner$/u, "");
    expect(reads).not.toContain(repoRoot);
    expect(reads.some((p) => p.endsWith(".env"))).toBe(false);
    expect(reads.some((p) => /[/\\](ws@|@types\+emscripten@)/u.test(p))).toBe(false);
    for (const p of reads) expect(p.startsWith(repoRoot), p).toBe(true);
  });

  it("KNOWN LIMIT: Node 24's permission model does not block network access", async () => {
    // Documented in the README. Guests have no network API; child.ts neuters the network builtins
    // as a second layer, and the guest tests above prove nothing connects. This test records that
    // the flags alone would not stop a connection, so a future Node that adds a network switch
    // should be adopted.
    const [result] = await inChild(`
      const net = require("net");
      const socket = net.connect(${canaryPort}, "127.0.0.1");
      socket.on("connect", () => { console.log("connected"); socket.destroy(); });
      socket.on("error", (e) => console.log("error", e.code));
    `);
    expect(result).toBe("connected");
    canaryHits = 0;
  });
});
