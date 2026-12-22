// The process-wide CLI call limit: calls beyond the limit wait (FIFO), the wait happens before
// the inner client starts (so it never eats into the CLI timeout), permits survive failures,
// and grading keeps an unlimited client.
import { describe, expect, it } from "vitest";
import { getGenerationClient, getLlmClient } from "@/server/llm/client";
import { ConcurrencyLimitedClient, Semaphore } from "@/server/llm/limit";
import type { LlmClient, LlmRequest, LlmResponse } from "@/server/llm/types";
import { GENERATION_QUEUE_COUNT, semaphoreWaitBudgetSeconds } from "@/server/jobs/generation-jobs";

const request = (prompt: string): LlmRequest => ({
  model: "fake-model",
  system: "system",
  prompt,
  schema: { type: "object" },
});

/** Records when each call starts and ends; each call takes `ms` and can be told to fail. */
class SlowClient implements LlmClient {
  readonly events: string[] = [];
  inFlight = 0;
  maxInFlight = 0;

  constructor(private readonly ms: number) {}

  async generate(req: LlmRequest): Promise<LlmResponse> {
    this.events.push(`start ${req.prompt}`);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await new Promise((resolve) => setTimeout(resolve, this.ms));
    this.inFlight--;
    this.events.push(`end ${req.prompt}`);
    if (req.prompt.startsWith("fail")) throw new Error(`boom ${req.prompt}`);
    return {
      data: { prompt: req.prompt },
      rawText: "{}",
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      estCostUsd: 0,
      latencyMs: this.ms,
      sessionId: null,
    };
  }
}

describe("ConcurrencyLimitedClient", () => {
  it("runs two parallel generate calls one after the other when the limit is 1", async () => {
    const inner = new SlowClient(30);
    const client = new ConcurrencyLimitedClient(inner, new Semaphore(1));
    const results = await Promise.all([
      client.generate(request("a")),
      client.generate(request("b")),
    ]);
    expect(results.map((r) => (r.data as { prompt: string }).prompt)).toEqual(["a", "b"]);
    // b's inner call (where the CLI timeout starts) begins only after a has finished.
    expect(inner.events).toEqual(["start a", "end a", "start b", "end b"]);
    expect(inner.maxInFlight).toBe(1);
  });

  it("serves waiters in arrival order and allows up to the limit at once", async () => {
    const inner = new SlowClient(20);
    const client = new ConcurrencyLimitedClient(inner, new Semaphore(2));
    await Promise.all(["a", "b", "c", "d"].map((p) => client.generate(request(p))));
    expect(inner.maxInFlight).toBe(2);
    const starts = inner.events.filter((e) => e.startsWith("start"));
    expect(starts).toEqual(["start a", "start b", "start c", "start d"]);
  });

  it("releases the permit when a call fails", async () => {
    const inner = new SlowClient(10);
    const semaphore = new Semaphore(1);
    const client = new ConcurrencyLimitedClient(inner, semaphore);
    const [failed, ok] = await Promise.allSettled([
      client.generate(request("fail-1")),
      client.generate(request("b")),
    ]);
    expect(failed.status).toBe("rejected");
    expect(ok.status).toBe("fulfilled");
    expect(semaphore.waiting).toBe(0);
    await expect(client.generate(request("c"))).resolves.toBeDefined();
  });

  it("rejects a semaphore without a positive whole number of permits", () => {
    expect(() => new Semaphore(0)).toThrow(/positive/);
    expect(() => new Semaphore(1.5)).toThrow(/positive/);
  });
});

describe("client wiring", () => {
  it("keeps grading on the unlimited client and shares one limited generation client", () => {
    expect(getGenerationClient()).toBeInstanceOf(ConcurrencyLimitedClient);
    expect(getGenerationClient()).toBe(getGenerationClient());
    expect(getLlmClient()).not.toBeInstanceOf(ConcurrencyLimitedClient);
  });
});

describe("job expiry headroom for the shared permit", () => {
  it("budgets one full single-stage job per other active generation job", () => {
    expect(GENERATION_QUEUE_COUNT).toBe(8);
    // Limit 1: seven other jobs, two 600 s calls each.
    expect(semaphoreWaitBudgetSeconds(600_000, 1)).toBe(8400);
    // Limit 2: fifteen other jobs over two permits.
    expect(semaphoreWaitBudgetSeconds(600_000, 2)).toBe(9000);
  });
});
