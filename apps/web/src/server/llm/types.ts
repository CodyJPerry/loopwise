// Model boundary types. No "@/" imports so scripts can load these files by relative path.

export type JsonSchema = Record<string, unknown>;

export type LlmRequest = {
  /** System prompt text. Keep it byte-identical across calls that should share the CLI's cache. */
  system: string;
  /** User turn (stage instructions plus stage inputs). */
  prompt: string;
  /** Self-contained JSON Schema (no $ref) the structured output must match. */
  schema: JsonSchema;
  model: string;
  /** Overrides the client's default timeout. */
  timeoutMs?: number;
  /**
   * Built-in tools this one call may use (web search and fetch). Only the program research call
   * sets it; every other call runs with no tools.
   */
  tools?: readonly ("WebSearch" | "WebFetch")[];
};

export type LlmUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type LlmResponse = {
  /** The structured output. Not yet validated by our own Ajv or semantic checks. */
  data: unknown;
  rawText: string;
  usage: LlmUsage;
  /** List-price estimate reported by the CLI. Not a bill on a subscription. */
  estCostUsd: number | null;
  latencyMs: number;
  sessionId: string | null;
};

/** One interface for every model call so a second provider (Anthropic API) can slot in later. */
export interface LlmClient {
  generate(request: LlmRequest): Promise<LlmResponse>;
}

export const ZERO_USAGE: LlmUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
