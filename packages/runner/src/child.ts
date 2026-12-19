// Entry point of the sandbox child process. Spawned by RunnerPool as
//   node --permission --allow-fs-read=... --max-old-space-size=256 child.ts <language>
// with an empty environment. Reads one JSON request per line on stdin and answers one JSON
// response per line on stdout. Node runs this file directly (type stripping), so imports here
// use ".ts" extensions and no TypeScript-only syntax such as enums.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { LANGUAGES, MAX_LINE_BYTES } from "./protocol.ts";
import type { ChildRequest, ChildResponse, Language } from "./protocol.ts";
import type { Engine } from "./engines/types.ts";

const language = process.argv[2] as Language;
if (!LANGUAGES.includes(language)) {
  process.stderr.write("runner child: unknown language\n");
  process.exit(2);
}

function send(response: ChildResponse): void {
  process.stdout.write(`${JSON.stringify(response)}\n`);
}

/**
 * Node 24's permission model has no network switch. Guest code is not given any network API
 * (QuickJS has none; Pyodide has an empty jsglobals), so these steps are defence in depth against
 * a hypothetical guest-to-host escape: make the network-capable builtins and globals unusable.
 */
async function removeNetworkAccess(): Promise<void> {
  // stdio over pipes is built lazily on net.Socket: create the streams before it is neutered.
  void process.stdin;
  void process.stdout;
  void process.stderr;
  // Builtins Pyodide's loader touches that sit on top of net: load them before net is neutered.
  await Promise.all(
    ["node:tty", "node:readline", "node:stream", "node:crypto", "node:vm"].map((n) => import(n)),
  );
  const names = [
    "node:net",
    "node:tls",
    "node:dgram",
    "node:http",
    "node:https",
    "node:http2",
    "node:dns",
    "node:child_process",
    "node:cluster",
    "node:worker_threads",
  ];
  const refuse = () => {
    throw new Error("Not available in the sandbox");
  };
  const neuter = (target: object) => {
    for (const key of Object.getOwnPropertyNames(target)) {
      const descriptor = Object.getOwnPropertyDescriptor(target, key);
      if (!descriptor?.configurable) continue;
      // Getters (lazy classes such as BlockList) and plain functions alike become a refusal.
      if (descriptor.get || typeof descriptor.value === "function") {
        Object.defineProperty(target, key, { value: refuse, writable: false, configurable: false });
      }
    }
  };
  // Load every module first (they require each other), then neuter them all.
  const loaded = await Promise.all(
    [...names, "node:dns/promises"].map(
      async (name) => ((await import(name)) as { default: object }).default,
    ),
  );
  loaded.forEach(neuter);
  syncBuiltinESMExports();
  const globals = globalThis as Record<string, unknown>;
  for (const name of ["fetch", "WebSocket", "EventSource", "XMLHttpRequest"]) delete globals[name];
}

async function bootEngine(): Promise<Engine> {
  if (language !== "python") {
    const { createQuickJsEngine } = await import("./engines/quickjs.ts");
    return createQuickJsEngine(language);
  }
  // Emscripten's Node filesystem init calls process.binding("constants"), which the permission
  // model denies. Give it exactly that, only while Pyodide boots.
  const host = process as unknown as { binding: (name: string) => unknown };
  const originalBinding = host.binding;
  host.binding = (name: string) => {
    if (name === "constants") return { fs: fs.constants };
    throw new Error("Not available in the sandbox");
  };
  try {
    const { createPyodideEngine } = await import("./engines/pyodide.ts");
    return await createPyodideEngine();
  } finally {
    host.binding = originalBinding;
  }
}

await removeNetworkAccess();
const engine = await bootEngine();
send({ ready: true });

let buffered = "";
const queue: string[] = [];
let busy = false;

/** Replies larger than this are refused, so a huge answer is not mistaken for a crash. */
const MAX_REPLY_BYTES = 200 * 1024;

async function handle(line: string): Promise<void> {
  let request: ChildRequest;
  try {
    request = JSON.parse(line) as ChildRequest;
  } catch {
    process.exit(3);
  }
  const failure = (message: string): ChildResponse => ({
    id: request.id,
    status: "error",
    cases: request.cases.map((c) => ({ index: c.index, error: message })),
    stdout: "",
    error: message,
  });
  let response: ChildResponse;
  try {
    if (engine.prepare) {
      engine.prepare(request);
      send({ id: request.id, phase: "compiled" });
    }
    response = { id: request.id, ...(await engine.run(request)) };
    if (Buffer.byteLength(JSON.stringify(response)) > MAX_REPLY_BYTES) {
      response = failure("The result is too large to compare");
    }
  } catch (error) {
    // Freeing or serialising a very deeply nested result overflows a stack: QuickJS aborts (its
    // WebAssembly module is then unusable) or this process throws a RangeError.
    const message = error instanceof Error ? error.message : "";
    const tooDeep = error instanceof RangeError || message.startsWith("Aborted(");
    response = failure(
      tooDeep
        ? "The result is too deeply nested to compare"
        : "The code runner failed on this request",
    );
    // An aborted WebAssembly module cannot serve another request: answer, then exit so the pool
    // starts a fresh child.
    if (message.startsWith("Aborted(")) {
      send(response);
      process.stdout.write("", () => process.exit(0));
      return;
    }
  }
  send(response);
}

async function pump(): Promise<void> {
  if (busy) return;
  busy = true;
  for (let line = queue.shift(); line !== undefined; line = queue.shift()) await handle(line);
  busy = false;
}

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buffered += chunk;
  if (Buffer.byteLength(buffered) > MAX_LINE_BYTES) process.exit(4);
  let newline = buffered.indexOf("\n");
  while (newline !== -1) {
    queue.push(buffered.slice(0, newline));
    buffered = buffered.slice(newline + 1);
    newline = buffered.indexOf("\n");
  }
  void pump();
});
process.stdin.on("end", () => process.exit(0));
