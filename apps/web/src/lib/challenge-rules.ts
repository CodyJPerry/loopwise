import "server-only";
import { CODE_LIMITS } from "contracts";
import { getConfig } from "@/config";
import type { ChallengeRules } from "@/lib/challenge";

/** The limits the challenge workspace explains, read on the server and passed as props. */
export function challengeRules(): ChallengeRules {
  return {
    minWords: getConfig().codeChallenges.explanationMinWords,
    runSeconds: CODE_LIMITS.testRunMs / 1000,
    memoryMb: CODE_LIMITS.memoryBytes / (1024 * 1024),
    outputKb: CODE_LIMITS.outputBytes / 1024,
  };
}
