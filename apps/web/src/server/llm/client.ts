// Entry point for model calls: the LlmClient interface and the configured provider.
// Only the Claude Code CLI provider exists in the MVP (subscription login, no API key).
import { getConfig } from "@/config";
import { ClaudeCliClient } from "./claude-cli";
import { ConcurrencyLimitedClient, Semaphore } from "./limit";
import type { LlmClient } from "./types";

export {
  ClaudeCliClient,
  activeCliProcessCount,
  killActiveCliProcesses,
  parseCliOutput,
} from "./claude-cli";
export { LlmError, isLlmError, type LlmErrorKind } from "./errors";
export type { JsonSchema, LlmClient, LlmRequest, LlmResponse, LlmUsage } from "./types";

let client: LlmClient | undefined;
let generationClient: LlmClient | undefined;

/**
 * The unlimited client. Used for grading, which runs synchronously in the web process while the
 * learner waits, so it must never queue behind background generation.
 */
export function getLlmClient(): LlmClient {
  if (!client) {
    const { claudeCliPath, claudeTimeoutMs } = getConfig();
    client = new ClaudeCliClient({ cliPath: claudeCliPath, timeoutMs: claudeTimeoutMs });
  }
  return client;
}

/**
 * The client for generation stages (worker jobs). Every generation call in this process shares one
 * semaphore sized by GENERATION_CONCURRENCY, whichever queue the job came from. The limit is per
 * process: grading in the web process is not affected.
 */
export function getGenerationClient(): LlmClient {
  if (!generationClient) {
    generationClient = new ConcurrencyLimitedClient(
      getLlmClient(),
      new Semaphore(getConfig().generationConcurrency),
    );
  }
  return generationClient;
}
