// The code-challenge part of the quiz, assessment and targeted-practice prompts, plus the count
// rule each stage enforces. One shared partial (prompts/code-challenges/vN.md) so the three stages
// cannot drift; its version is appended to the stage's prompt_version when it is used.
import { ASSESSMENT_MIX, type CodeLanguage, type Quiz } from "contracts";
import { loadPrompt, renderPrompt } from "@/server/llm/prompts";

export const LANGUAGE_NAMES: Record<CodeLanguage, string> = {
  javascript: "JavaScript",
  typescript: "TypeScript",
  python: "Python",
};

/** Written into the prompt for topics without a code language (the static checks reject challenges). */
export const NO_CODE_SECTION =
  "## Code challenges\n\nThis topic has no code language, so do not write `code_challenge` items and do not add a `code` object to any item.";

/** Inclusive range of code_challenge items a stage must produce on a code topic. */
export type ChallengeRange = { min: number; max: number };

/** Initial practice quiz: 1 or 2 per module. */
export const QUIZ_CHALLENGES: ChallengeRange = { min: 1, max: 2 };

/**
 * Targeted, prescription or refresher set: at most one per target concept. No minimum of its own:
 * a 3-item set for one concept holds explain_why, a choice item and one more, so the "at least one
 * code item" rule is shared with predict_output (checkTargetedCodeItem in module-checks.ts).
 */
export const targetedChallenges = (targetCount: number): ChallengeRange => ({
  min: 0,
  max: Math.max(1, targetCount),
});

/** Assessment: at least 1, at most 40% of the items (the contracts mix rule enforces it). */
export const assessmentChallenges = (itemCount: number): ChallengeRange => ({
  min: ASSESSMENT_MIX.codeChallenge.minItems,
  max: Math.max(
    ASSESSMENT_MIX.codeChallenge.minItems,
    Math.floor(itemCount * ASSESSMENT_MIX.codeChallenge.maxShare),
  ),
});

/** "Include 1 or 2 `kind` items in this quiz." plus an optional extra sentence. */
export function countRule(
  range: ChallengeRange,
  scope: string,
  extra = "",
  kind = "code_challenge",
): string {
  const amount =
    range.min === 0
      ? `up to ${range.max}`
      : range.min === range.max
        ? `exactly ${range.min}`
        : range.max === range.min + 1
          ? `${range.min} or ${range.max}`
          : `at least ${range.min} and at most ${range.max}`;
  return `Include ${amount} \`${kind}\` item${range.max === 1 ? "" : "s"} in ${scope}.${extra ? ` ${extra}` : ""}`;
}

export const QUIZ_COUNT_RULE = countRule(
  QUIZ_CHALLENGES,
  "this quiz",
  "They count toward the item total above and toward the written share.",
);

export const targetedCountRule = (targetCount: number) =>
  countRule(
    targetedChallenges(targetCount),
    "this set",
    "At most one per target concept; each counts as one of its concept's items.",
  );

export const assessmentCountRule = (itemCount: number) =>
  countRule(
    assessmentChallenges(itemCount),
    "this assessment",
    `Code challenges count as written items. For ${itemCount} items that means at most ${assessmentChallenges(itemCount).max}.`,
  );

/**
 * The `{{code_challenges}}` value for a stage prompt and the version to record, or the fixed
 * "no code challenges" text (version null) when the topic has no code language.
 */
export async function codeChallengeSection(
  language: CodeLanguage | null,
  rule: string,
): Promise<{ text: string; version: string | null }> {
  if (!language) return { text: NO_CODE_SECTION, version: null };
  const partial = await loadPrompt("code-challenges");
  return {
    text: renderPrompt(partial.text, {
      language,
      language_name: LANGUAGE_NAMES[language],
      count_rule: rule,
    }),
    version: partial.version,
  };
}

/** A code topic gets the stage's number of challenges; non-code topics are left to the static checks. */
export function checkChallengeCount(
  quiz: Quiz,
  language: CodeLanguage | null,
  range: ChallengeRange,
): string[] {
  if (!language) return [];
  const count = quiz.items.filter((i) => i.kind === "code_challenge").length;
  if (count < range.min) {
    return [
      `this is a ${language} topic, so include at least ${range.min} code_challenge item${range.min === 1 ? "" : "s"}; there ${count === 1 ? "is" : "are"} ${count}`,
    ];
  }
  if (count > range.max) {
    return [`there are ${count} code_challenge items; include at most ${range.max}`];
  }
  return [];
}
