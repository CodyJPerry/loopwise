// The predict-the-output part of the quiz, assessment and targeted-practice prompts, plus the count
// rule each stage enforces. One shared partial (prompts/predict-output/vN.md) so the three stages
// cannot drift; its version is appended to the stage's prompt_version when it is used.
import { ASSESSMENT_MIX, type CodeLanguage, type Quiz } from "contracts";
import { loadPrompt, renderPrompt } from "@/server/llm/prompts";
import { countRule, LANGUAGE_NAMES, type ChallengeRange } from "./code-prompts";

const KIND = "predict_output";

/** Written into the prompt for topics without a code language (the static checks reject the kind). */
export const NO_PREDICT_SECTION =
  "## Predict the output\n\nThis topic has no code language, so do not write `predict_output` items and do not add a `predict` object to any item.";

/** Initial practice quiz: 1 or 2 per module. */
export const QUIZ_PREDICTS: ChallengeRange = { min: 1, max: 2 };

/** Targeted, prescription or refresher set: at most one per target concept; see targetedChallenges. */
export const targetedPredicts = (targetCount: number): ChallengeRange => ({
  min: 0,
  max: Math.max(1, targetCount),
});

/** Most recall items (multiple_choice plus predict_output) an assessment of `itemCount` may hold. */
export const assessmentRecallBudget = (itemCount: number) =>
  Math.floor(itemCount * ASSESSMENT_MIX.maxRecallShare);

/**
 * Assessment: optional, at most 2, and inside the recall budget shared with multiple choice (the
 * contracts mix rule enforces the shared budget). Not required, because the budget is small on
 * short assessments and an assessment that fails validation costs a whole Opus call.
 */
export const assessmentPredicts = (itemCount: number): ChallengeRange => ({
  min: 0,
  max: Math.min(2, assessmentRecallBudget(itemCount)),
});

export const QUIZ_PREDICT_RULE = countRule(
  QUIZ_PREDICTS,
  "this quiz",
  "They count toward the item total above but are not written items.",
  KIND,
);

export const targetedPredictRule = (targetCount: number) =>
  countRule(
    targetedPredicts(targetCount),
    "this set",
    "At most one per target concept; each counts as one of its concept's items and does not replace its `explain_why`.",
    KIND,
  );

export function assessmentPredictRule(itemCount: number): string {
  const budget = assessmentRecallBudget(itemCount);
  const range = assessmentPredicts(itemCount);
  if (range.max === 0) {
    return `Do not write \`predict_output\` items in this assessment: with ${itemCount} items there is no room in the 30% limit for multiple_choice plus predict_output.`;
  }
  return countRule(
    range,
    "this assessment",
    `They are not written items: multiple_choice plus predict_output together stay within 30%, which for ${itemCount} items means at most ${budget} of the two kinds combined.`,
    KIND,
  );
}

/**
 * The `{{predict_output}}` value for a stage prompt and the version to record, or the fixed
 * "no predict_output" text (version null) when the topic has no code language.
 */
export async function predictOutputSection(
  language: CodeLanguage | null,
  rule: string,
): Promise<{ text: string; version: string | null }> {
  if (!language) return { text: NO_PREDICT_SECTION, version: null };
  const partial = await loadPrompt("predict-output");
  return {
    text: renderPrompt(partial.text, {
      language,
      language_name: LANGUAGE_NAMES[language],
      count_rule: rule,
    }),
    version: partial.version,
  };
}

/** A code topic gets the stage's number of predict_output items; non-code topics are left to the static checks. */
export function checkPredictCount(
  quiz: Quiz,
  language: CodeLanguage | null,
  range: ChallengeRange,
): string[] {
  if (!language) return [];
  const count = quiz.items.filter((i) => i.kind === KIND).length;
  if (count < range.min) {
    return [
      `this is a ${language} topic, so include at least ${range.min} predict_output item${range.min === 1 ? "" : "s"}; there ${count === 1 ? "is" : "are"} ${count}`,
    ];
  }
  if (count > range.max) {
    return [`there are ${count} predict_output items; include at most ${range.max}`];
  }
  return [];
}
