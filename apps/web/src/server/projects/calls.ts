// The two project calls: write a brief, review a submission. Each builds its prompt, calls through
// `validatedCall` (Ajv, the semantic checks, one retry with the errors) and returns validated data.
// Neither passes tools (the default CLI arguments send `--tools ""`): the server fetches the repo
// and the model only ever reads the bundle in the prompt. No database access here.
import {
  checkProjectBrief,
  projectBriefNotes,
  checkProjectReview,
  dereferenceFor,
  validate,
  type ProjectBrief,
  type ProjectReview,
} from "contracts";
import { validatedCall, type AttemptRecord, type GenerationDeps } from "@/server/llm/generate";
import { loadPrompt, renderPrompt } from "@/server/llm/prompts";
import type { LlmClient } from "@/server/llm/types";
import {
  briefVars,
  reviewVars,
  type BriefPromptInput,
  type ProjectDepth,
  type ProjectKind,
  type ReviewPromptInput,
} from "./prompts";

export type ProjectCallDeps = {
  client: LlmClient;
  model: string;
  /** One entry per model call, good or bad (the service keeps them on the row). */
  record: (attempt: AttemptRecord) => Promise<void>;
};

const generationDeps = (deps: ProjectCallDeps): GenerationDeps => ({
  client: deps.client,
  record: deps.record,
});

const versionLabel = (...parts: string[]) => parts.join("+");

export type BriefCallInput = BriefPromptInput & {
  /** The depth and hours the checks use (hours null skips the hours rule). */
  checkDepth: ProjectDepth;
};

export async function callProjectBrief(
  input: BriefCallInput,
  deps: ProjectCallDeps,
): Promise<{ brief: ProjectBrief; promptVersion: string; attempts: number; notes: string[] }> {
  const [system, task] = await Promise.all([
    loadPrompt("project-system"),
    loadPrompt("project-brief"),
  ]);
  const prompt = renderPrompt(task.text, briefVars(input));
  const promptVersion = versionLabel(system.version, task.version);
  const kind: ProjectKind = input.kind;
  const conceptKeys = input.conceptOffers.map((o) => o.key);
  const result = await validatedCall<ProjectBrief>(
    {
      stage: "project-brief",
      system: system.text,
      prompt,
      promptVersion,
      model: deps.model,
      schema: await dereferenceFor("project-brief"),
      validate: (raw) => {
        const schema = validate("project-brief", raw);
        if (!schema.ok) return schema;
        const errors = checkProjectBrief(schema.data, {
          kind,
          depth: input.checkDepth,
          courseHours: input.course.hours,
          conceptKeys,
        });
        return errors.length ? { ok: false, errors } : { ok: true, data: schema.data };
      },
    },
    generationDeps(deps),
  );
  // Soft findings (an untagged required story) never fail the brief; the service records them.
  return {
    brief: result.data,
    promptVersion,
    attempts: result.attempts,
    notes: projectBriefNotes(result.data, conceptKeys),
  };
}

export async function callProjectReview(
  input: ReviewPromptInput,
  deps: ProjectCallDeps,
): Promise<{ review: ProjectReview; promptVersion: string; attempts: number }> {
  const [system, task] = await Promise.all([
    loadPrompt("project-system"),
    loadPrompt("project-review"),
  ]);
  const prompt = renderPrompt(task.text, reviewVars(input));
  const promptVersion = versionLabel(system.version, task.version);
  const result = await validatedCall<ProjectReview>(
    {
      stage: "project-review",
      system: system.text,
      prompt,
      promptVersion,
      model: deps.model,
      schema: await dereferenceFor("project-review"),
      validate: (raw) => {
        const schema = validate("project-review", raw);
        if (!schema.ok) return schema;
        const errors = checkProjectReview(schema.data, {
          storyIds: input.brief.user_stories.map((s) => s.id),
          files: input.files.map((f) => ({ path: f.path, lineCount: f.lineCount })),
        });
        return errors.length ? { ok: false, errors } : { ok: true, data: schema.data };
      },
    },
    generationDeps(deps),
  );
  return { review: result.data, promptVersion, attempts: result.attempts };
}
