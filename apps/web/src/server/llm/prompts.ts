// Loads versioned prompt files from the repo's prompts/<stage>/v<N>.md and fills {{placeholders}}.
// Versions are pinned here on purpose: bumping one is a deliberate change that shows up in the
// `generations.prompt_version` column, so output quality can be compared across versions.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const PROMPT_VERSIONS = {
  // v2: fenced code blocks with a language tag in every text field (code challenges milestone).
  // v3: teacher persona. The sources are evidence, not the subject; never narrate a source.
  system: 3,
  // v2 (concept map, merge, learning path): model the subject, never the source's structure.
  "concept-map": 2,
  "concept-map-merge": 2,
  "learning-path": 2,
  // v2: code_challenge items (shared rules in code-challenges/v1).
  // v3: predict_output items (shared rules in predict-output/v1).
  // v4: question-type rules (multiple_choice, multi_select) and the lesson outline.
  quiz: 4,
  // v2: code challenges (the learner's code and test results next to the explanation).
  // v3: mentor voice in feedback; never narrates the source.
  grading: 3,
  // v2: written about the subject, not "the source says".
  "study-guide": 2,
  // v3 (both): predict_output slot.
  // v4 (both): question-type rules (multiple_choice, multi_select); practice also gets the lesson
  // outline.
  assessment: 4,
  "practice-targeted": 4,
  "code-challenges": 1,
  "predict-output": 1,
  // v2: patient-expert arc (why, idea, example, mistake, try it); sections may mix sourced and own material.
  lessons: 2,
  // Program drafting (one-off calls, not the topic envelope, so they have their own system prompt).
  "program-system": 1,
  "program-research": 1,
  "program-draft": 1,
  "course-redraft": 1,
  "program-replan": 1,
  // Project challenges: their own system prompt (brief and review share it byte for byte).
  "project-system": 1,
  "project-brief": 2,
  "project-review": 1,
} as const;

export type PromptStage = keyof typeof PROMPT_VERSIONS;

export type LoadedPrompt = { text: string; version: string };

let promptsRoot: string | undefined;

/**
 * Finds the repo's prompts/ directory by walking up from the working directory. The web app and
 * worker run from apps/web, scripts run from the repo root, and Next bundles server code, so a
 * path relative to this file is not reliable.
 */
function findPromptsRoot(): string {
  if (promptsRoot) return promptsRoot;
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, "prompts");
    if (existsSync(path.join(candidate, "system"))) return (promptsRoot = candidate);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`Could not find the prompts/ directory above ${process.cwd()}`);
}

export async function loadPrompt(
  stage: PromptStage,
  version: number = PROMPT_VERSIONS[stage],
): Promise<LoadedPrompt> {
  const file = path.join(findPromptsRoot(), stage, `v${version}.md`);
  const text = await readFile(file, "utf8");
  return { text: text.trimEnd(), version: `${stage}/v${version}` };
}

/**
 * The paragraph added to a stage's USER message (never the system prompt, which must stay
 * byte-identical for caching) when a topic's source is a course outline.
 */
export async function loadOutlineNote(): Promise<LoadedPrompt> {
  const file = path.join(findPromptsRoot(), "companion", "outline-note-v1.md");
  return { text: (await readFile(file, "utf8")).trimEnd(), version: "companion/outline-note-v1" };
}

/** Replaces every {{name}} with vars[name]. A placeholder without a value is a bug: throw. */
export function renderPrompt(template: string, vars: Record<string, string | number>): string {
  return template.replaceAll(/\{\{\s*([a-z_]+)\s*\}\}/g, (_match, name: string) => {
    const value = vars[name];
    if (value === undefined) throw new Error(`Prompt placeholder {{${name}}} has no value`);
    return String(value);
  });
}
