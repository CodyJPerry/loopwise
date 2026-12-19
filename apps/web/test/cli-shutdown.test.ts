// Worker shutdown stops running `claude` children (SIGTERM, then SIGKILL) and the stopped calls
// surface as the retryable "interrupted" error, never as bad output. Uses fake long-running CLI
// scripts from test/fixtures/cli instead of the real binary.
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  activeCliProcessCount,
  ClaudeCliClient,
  killActiveCliProcesses,
  resetCliShutdownForTests,
} from "@/server/llm/claude-cli";
import { LlmError } from "@/server/llm/errors";
import { failureMessage } from "@/server/services/generation";

const fixture = (name: string) => path.join(import.meta.dirname, "fixtures", "cli", name);
const request = { model: "fake", system: "system", prompt: "prompt", schema: { type: "object" } };

/** Node needs a moment after spawn before a fixture's SIGTERM handler is installed. */
const FIXTURE_STARTUP_MS = 500;

async function waitForChildren(count: number): Promise<void> {
  const deadline = Date.now() + 5000;
  while (activeCliProcessCount() < count) {
    if (Date.now() > deadline) throw new Error(`expected ${count} running CLI children`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await new Promise((resolve) => setTimeout(resolve, FIXTURE_STARTUP_MS));
}

afterEach(async () => {
  await killActiveCliProcesses(100); // never leave a fake child behind
  resetCliShutdownForTests();
});

describe("killActiveCliProcesses", () => {
  it("stops a running call with SIGTERM and rejects it as a retryable interruption", async () => {
    const client = new ClaudeCliClient({ cliPath: fixture("slow-cli.mjs"), timeoutMs: 60_000 });
    const call = client.generate(request);
    const outcome = call.catch((error: unknown) => error);
    await waitForChildren(1);

    const started = Date.now();
    expect(await killActiveCliProcesses(2000)).toBe(1);
    expect(Date.now() - started).toBeLessThan(2000); // exited on SIGTERM, no SIGKILL wait

    const error = await outcome;
    expect(error).toBeInstanceOf(LlmError);
    expect(error).toMatchObject({ kind: "interrupted", retryable: true });
    expect(activeCliProcessCount()).toBe(0);
  });

  it("falls back to SIGKILL when a child ignores SIGTERM", async () => {
    const client = new ClaudeCliClient({ cliPath: fixture("stubborn-cli.mjs"), timeoutMs: 60_000 });
    const outcomes = [client.generate(request), client.generate(request)].map((call) =>
      call.catch((error: unknown) => error),
    );
    await waitForChildren(2);

    const started = Date.now();
    expect(await killActiveCliProcesses(300)).toBe(2);
    expect(Date.now() - started).toBeGreaterThanOrEqual(300);

    for (const error of await Promise.all(outcomes)) {
      expect(error).toMatchObject({ kind: "interrupted", retryable: true });
    }
    expect(activeCliProcessCount()).toBe(0);
  });

  it("refuses new calls once shutdown has begun", async () => {
    await killActiveCliProcesses();
    const client = new ClaudeCliClient({ cliPath: fixture("slow-cli.mjs"), timeoutMs: 60_000 });
    await expect(client.generate(request)).rejects.toMatchObject({ kind: "interrupted" });
    expect(activeCliProcessCount()).toBe(0);
  });

  it("tells the learner it will retry, even on the job's last attempt", () => {
    const interrupted = new LlmError("interrupted", "stopped");
    expect(interrupted.learnerMessage).toMatch(/retry automatically/);
    // The job layer passes lastAttempt=false for interruptions (see handleJobFailure).
    expect(failureMessage(interrupted, false)).toMatch(/retry automatically/);
  });
});
