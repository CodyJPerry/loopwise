import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { ClaudeCliClient } from "../apps/web/src/server/llm/claude-cli";
import { LlmError } from "../apps/web/src/server/llm/errors";

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");

// Load .env without overriding variables already set in the shell.
const envPath = path.join(root, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match?.[1] && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
}

type Result = { name: string; ok: boolean; required: boolean; detail: string };
const results: Result[] = [];

async function check(name: string, required: boolean, fn: () => Promise<string>): Promise<void> {
  try {
    results.push({ name, ok: true, required, detail: await fn() });
  } catch (error) {
    const detail = error instanceof Error ? (error.message.split("\n")[0] ?? "failed") : "failed";
    results.push({ name, ok: false, required, detail });
  }
}

async function version(cmd: string, args: string[]): Promise<string> {
  const { stdout, stderr } = await run(cmd, args, { timeout: 10_000 });
  return (stdout || stderr).trim().split("\n")[0] ?? "";
}

function tcpReachable(host: string, port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port, timeout: 3000 });
    socket.once("connect", () => {
      socket.destroy();
      resolve(`${host}:${port} accepting connections`);
    });
    const fail = (why: string) => {
      socket.destroy();
      reject(new Error(`${host}:${port} ${why}`));
    };
    socket.once("timeout", () => fail("timed out"));
    socket.once("error", (e) => fail(e.message));
  });
}

await check("Docker", true, async () => {
  const { stdout } = await run("docker", ["info", "--format", "{{.ServerVersion}}"], {
    timeout: 15_000,
  });
  return `daemon running, server ${stdout.trim()}`;
});

await check("Postgres", true, async () => {
  const url = new URL(
    process.env.DATABASE_URL ?? "postgres://loopwise:loopwise@127.0.0.1:5433/loopwise",
  );
  return tcpReachable(url.hostname, Number(url.port || 5432));
});

await check("pdftotext", false, () => version("pdftotext", ["-v"]).then((v) => v || "installed"));
await check("yt-dlp", false, () => version("yt-dlp", ["--version"]));

const cliPath = process.env.CLAUDE_CLI_PATH || "claude";
await check("claude CLI", true, () => version(cliPath, ["--version"]));

// --probe: one tiny schema-validated call through the same client the app uses, to prove the
// subscription login works headless (costs a few hundred Haiku tokens of usage).
const PROBE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["ok", "word"],
  properties: { ok: { type: "boolean" }, word: { type: "string" } },
};

if (process.argv.includes("--probe")) {
  await check("claude login (probe)", true, async () => {
    const client = new ClaudeCliClient({ cliPath, timeoutMs: 120_000 });
    try {
      const res = await client.generate({
        system: "You are a connectivity probe. Answer with the requested JSON only.",
        prompt: 'Return ok set to true and word set to "ready".',
        schema: PROBE_SCHEMA,
        model: "haiku",
      });
      const data = res.data as { ok?: unknown; word?: unknown };
      if (data.ok !== true || typeof data.word !== "string") {
        throw new Error(`unexpected structured output ${JSON.stringify(res.data)}`);
      }
      return `subscription call ok (haiku, ${res.latencyMs} ms, ${res.usage.inputTokens + res.usage.cacheWriteTokens + res.usage.cacheReadTokens} input tokens)`;
    } catch (error) {
      if (error instanceof LlmError)
        throw new Error(`${error.learnerMessage} (${error.detail})`, { cause: error });
      throw error;
    }
  });
} else {
  results.push({
    name: "claude login",
    ok: true,
    required: false,
    detail: "not checked (run pnpm doctor --probe for one tiny real call)",
  });
}

await check("LOOPWISE_CAPTURE_TOKEN", false, async () => {
  if (!process.env.LOOPWISE_CAPTURE_TOKEN) throw new Error("not set (run pnpm setup)");
  return "set";
});

for (const r of results) {
  const mark = r.ok ? "ok  " : r.required ? "FAIL" : "warn";
  console.log(`[${mark}] ${r.name}: ${r.detail}`);
}

process.exitCode = results.some((r) => !r.ok && r.required) ? 1 : 0;
