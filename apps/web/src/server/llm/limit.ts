// Process-wide cap on concurrent model calls. pg-boss `localConcurrency` is per queue, so with
// several generation queues the worker could otherwise run one CLI call per queue at once, which
// burns the subscription's usage limit faster and defeats the shared prompt cache (parallel calls
// each write the cache instead of the later ones reading it).
import type { LlmClient, LlmRequest, LlmResponse } from "./types";

/** First-in, first-out counting semaphore. Waiters are served in arrival order. */
export class Semaphore {
  private available: number;
  private readonly waiters: (() => void)[] = [];

  constructor(readonly permits: number) {
    if (!Number.isInteger(permits) || permits < 1) {
      throw new Error(`Semaphore needs a positive whole number of permits, got ${permits}`);
    }
    this.available = permits;
  }

  /** Calls waiting for a permit right now. */
  get waiting(): number {
    return this.waiters.length;
  }

  /** Runs `task` while holding a permit; the permit is released however the task ends. */
  async withPermit<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.available > 0) {
      this.available--;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private release(): void {
    const next = this.waiters.shift();
    // Hand the permit straight to the next waiter so a new caller cannot jump the queue.
    if (next) next();
    else this.available++;
  }
}

/**
 * Wraps a client so at most `semaphore.permits` calls run at once. The wait happens before the
 * inner call starts, so it never counts toward the CLI timeout (the timer starts at spawn).
 */
export class ConcurrencyLimitedClient implements LlmClient {
  constructor(
    private readonly inner: LlmClient,
    private readonly semaphore: Semaphore,
  ) {}

  generate(request: LlmRequest): Promise<LlmResponse> {
    return this.semaphore.withPermit(() => this.inner.generate(request));
  }
}
