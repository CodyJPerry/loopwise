// A fake LlmClient for tests: the only seam that is replaced. Everything above it (validation,
// retry, persistence, logging) runs for real.
import type { LlmClient, LlmRequest, LlmResponse } from "@/server/llm/types";

export type FakeReply = unknown | Error;

export class FakeLlmClient implements LlmClient {
  readonly requests: LlmRequest[] = [];
  private readonly replies: FakeReply[];

  constructor(replies: FakeReply[]) {
    this.replies = [...replies];
  }

  async generate(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    if (this.replies.length === 0) throw new Error("FakeLlmClient: no reply queued");
    const reply = this.replies.shift();
    if (reply instanceof Error) throw reply;
    return {
      data: reply,
      rawText: JSON.stringify(reply),
      usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 0 },
      estCostUsd: 0.001,
      latencyMs: 42,
      sessionId: `fake-${this.requests.length}`,
    };
  }
}
