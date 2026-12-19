// Pure helpers for the code challenge workspace: how values, calls and runner statuses read to a
// learner, plus the localStorage draft format. No React, no server imports (the client bundle
// must not pull in `contracts`, which carries Ajv), so limits arrive as ChallengeRules props.
import type { LearnerCodeExample, LearnerCodeView } from "@/server/services/quizzes";

export type CodeLanguage = LearnerCodeView["language"];
export type RunStatus = "ok" | "error" | "timeout" | "memory" | "too_much_output";

/** Server-side limits the workspace explains to the learner. Built by `challengeRules()`. */
export type ChallengeRules = {
  minWords: number;
  runSeconds: number;
  memoryMb: number;
  outputKb: number;
};

export const DEFAULT_RULES: ChallengeRules = {
  minWords: 15,
  runSeconds: 2,
  memoryMb: 64,
  outputKb: 10,
};

export const LANGUAGE_LABEL: Record<CodeLanguage, string> = {
  javascript: "JavaScript",
  typescript: "TypeScript",
  python: "Python",
};

const MAX_VALUE_CHARS = 400;

/** JSON as Python writes it: True, False, None. Only for display. */
function toPythonLiteral(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number" || typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(toPythonLiteral).join(", ")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([k, v]) => `${JSON.stringify(k)}: ${toPythonLiteral(v)}`,
    );
    return `{${entries.join(", ")}}`;
  }
  return String(value);
}

function toJsLiteral(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? String(value);
  if (Array.isArray(value)) return `[${value.map(toJsLiteral).join(", ")}]`;
  const entries = Object.entries(value as Record<string, unknown>).map(
    ([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${toJsLiteral(v)}`,
  );
  return entries.length ? `{ ${entries.join(", ")} }` : "{}";
}

/** A value as the challenge's language writes it, shortened when it is very long. */
export function formatValue(value: unknown, language: CodeLanguage): string {
  const text = language === "python" ? toPythonLiteral(value) : toJsLiteral(value);
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS - 1)}…` : text;
}

/** The call an example makes, for the examples table: `labelAll(["ant", "bee"], "tiny-")`. */
export function describeCall(
  entry: string,
  example: Pick<LearnerCodeExample, "args" | "calls">,
  language: CodeLanguage,
  mode: LearnerCodeView["mode"],
): string {
  if (mode === "stdout") return "run the program";
  const args = example.args.map((a) => formatValue(a, language)).join(", ");
  const head = `${entry}(${args})`;
  if (!example.calls) return head;
  const calls = example.calls
    .map((c) => `(${c.map((a) => formatValue(a, language)).join(", ")})`)
    .join(" ");
  return `${head}, then call the result: ${calls}`;
}

/** One-line learner text for a runner status that stopped the code, or null for ok/error. */
export function stoppedMessage(status: RunStatus, rules: ChallengeRules): string | null {
  switch (status) {
    case "timeout":
      return `Stopped after ${rules.runSeconds} s, possible infinite loop.`;
    case "memory":
      return `Stopped: the code used more than ${rules.memoryMb} MB of memory.`;
    case "too_much_output":
      return `Stopped: the code printed more than ${rules.outputKb} KB.`;
    default:
      return null;
  }
}

/** First line of a runner error, which is what a learner needs (a location follows on line 2). */
export function errorSummary(error: string | undefined): { head: string; rest: string } | null {
  if (!error) return null;
  const [head = "", ...rest] = error.trim().split("\n");
  return { head, rest: rest.join("\n").trim() };
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed === "" ? 0 : trimmed.split(/\s+/u).length;
}

// ─── Drafts ──────────────────────────────────────────────────────────────────

export type ChallengeDraft = { code: string; explanation: string; savedAt: number };

const DRAFT_PREFIX = "loopwise:challenge:";

export const draftKey = (activityId: string) => `${DRAFT_PREFIX}${activityId}`;

/** Parses a stored draft; anything malformed is treated as no draft. */
export function parseDraft(raw: string | null): ChallengeDraft | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<ChallengeDraft>;
    if (typeof value.code !== "string") return null;
    return {
      code: value.code,
      explanation: typeof value.explanation === "string" ? value.explanation : "",
      savedAt: typeof value.savedAt === "number" ? value.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function readDraft(activityId: string): ChallengeDraft | null {
  try {
    return parseDraft(window.localStorage.getItem(draftKey(activityId)));
  } catch {
    return null; // storage disabled
  }
}

export function writeDraft(activityId: string, draft: ChallengeDraft): void {
  try {
    window.localStorage.setItem(draftKey(activityId), JSON.stringify(draft));
  } catch {
    // Storage full or disabled: the draft lives only in memory for this visit.
  }
}

export function clearDraft(activityId: string): void {
  try {
    window.localStorage.removeItem(draftKey(activityId));
  } catch {
    // ignore
  }
}
