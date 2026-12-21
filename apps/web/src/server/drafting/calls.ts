// The four program drafting calls. Each builds its prompt, calls through `validatedCall` (Ajv, the
// semantic checks, one retry with the errors) and returns validated data. The research call is the
// only one that passes tools. No database access here: services own the rows.
import {
  analyzeProgramDraft,
  checkCourseRedraft,
  checkProgramDraft,
  checkProgramReplan,
  dereferenceFor,
  validate,
  type CourseRedraft,
  type DraftCheckContext,
  type DraftDepth,
  type ProgramDraft,
  type ProgramReplan,
  type ProgramResearch,
  type RedraftCheckContext,
  type ReplanCheckContext,
} from "contracts";
import { canonicalLibraryUrl } from "@/lib/library-url";
import type { DraftIntake } from "@/lib/program-draft";
import { RESEARCH_TOOLS } from "@/server/llm/claude-cli";
import { validatedCall, type AttemptRecord, type GenerationDeps } from "@/server/llm/generate";
import { loadPrompt, renderPrompt } from "@/server/llm/prompts";
import type { LlmClient } from "@/server/llm/types";
import {
  budgetVars,
  clean,
  intakeBlock,
  libraryBlock,
  programBlock,
  researchBlock,
  type LibraryLine,
} from "./prompts";

export type CallDeps = {
  client: LlmClient;
  model: string;
  /** The research call's own, longer timeout. */
  researchTimeoutMs?: number;
  /** One entry per model call, good or bad (the service keeps them on the draft row). */
  record: (attempt: AttemptRecord) => Promise<void>;
};

const generationDeps = (deps: CallDeps): GenerationDeps => ({
  client: deps.client,
  record: deps.record,
});

const versionLabel = (...parts: string[]) => parts.join("+");

// ─── Research ────────────────────────────────────────────────────────────────

/** Every address must be a page Loopwise could store; the model gets one retry to fix them. */
export function checkResearch(research: ProgramResearch): string[] {
  const errors: string[] = [];
  for (const c of research.curricula) {
    if (!canonicalLibraryUrl(c.url))
      errors.push(`curriculum url ${c.url} is not a full https address`);
  }
  // Repeated pages are not an error: processResearch keeps the first of each.
  for (const s of research.sources) {
    if (!canonicalLibraryUrl(s.url)) errors.push(`source url ${s.url} is not a full https address`);
  }
  return errors;
}

export async function callResearch(
  input: { subject: string; depth: DraftDepth; intake: DraftIntake },
  deps: CallDeps,
): Promise<{ research: ProgramResearch; promptVersion: string }> {
  const [system, task] = await Promise.all([
    loadPrompt("program-system"),
    loadPrompt("program-research"),
  ]);
  const prompt = renderPrompt(task.text, {
    subject: clean(input.subject),
    intake: intakeBlock(input.intake),
    ...budgetVars(input.depth),
  });
  const promptVersion = versionLabel(system.version, task.version);
  const { data } = await validatedCall<ProgramResearch>(
    {
      stage: "program-research",
      system: system.text,
      prompt,
      promptVersion,
      model: deps.model,
      schema: await dereferenceFor("program-research"),
      timeoutMs: deps.researchTimeoutMs,
      tools: RESEARCH_TOOLS,
      validate: (raw) => {
        const schema = validate("program-research", raw);
        if (!schema.ok) return schema;
        const errors = checkResearch(schema.data);
        return errors.length ? { ok: false, errors } : { ok: true, data: schema.data };
      },
    },
    generationDeps(deps),
  );
  return { research: data, promptVersion };
}

// ─── Draft ───────────────────────────────────────────────────────────────────

export type DraftCallInput = {
  subject: string;
  depth: DraftDepth;
  intake: DraftIntake;
  research: ProgramResearch | null;
  library: LibraryLine[];
  existingTitles: string[];
  /** Validation context: which ids and urls the draft may use. */
  check: DraftCheckContext;
};

export async function callDraft(
  input: DraftCallInput,
  deps: CallDeps,
): Promise<{ draft: ProgramDraft; promptVersion: string; attempts: number }> {
  const [system, task] = await Promise.all([
    loadPrompt("program-system"),
    loadPrompt("program-draft"),
  ]);
  const prompt = renderPrompt(task.text, {
    subject: clean(input.subject),
    intake: intakeBlock(input.intake),
    research_block: researchBlock(input.research),
    library: libraryBlock(input.library),
    existing_titles: input.existingTitles.length
      ? input.existingTitles.map(clean).join("; ")
      : "(none)",
    ...budgetVars(input.depth),
  });
  const promptVersion = versionLabel(system.version, task.version);
  const result = await validatedCall<ProgramDraft>(
    {
      stage: "program-draft",
      system: system.text,
      prompt,
      promptVersion,
      model: deps.model,
      schema: await dereferenceFor("program-draft"),
      validate: (raw) => {
        const schema = validate("program-draft", raw);
        if (!schema.ok) return schema;
        const errors = checkProgramDraft(schema.data, input.check);
        return errors.length ? { ok: false, errors } : { ok: true, data: schema.data };
      },
    },
    generationDeps(deps),
  );
  return { draft: result.data, promptVersion, attempts: result.attempts };
}

// ─── Redraft ─────────────────────────────────────────────────────────────────

export type RedraftCallInput = {
  subject: string;
  depth: DraftDepth;
  intake: DraftIntake;
  draft: ProgramDraft;
  /** 0-based index of the course to replace. */
  index: number;
  instruction?: string;
  research: ProgramResearch | null;
  library: LibraryLine[];
  check: Pick<RedraftCheckContext, "libraryIds" | "researchUrls">;
};

export async function callRedraft(
  input: RedraftCallInput,
  deps: CallDeps,
): Promise<{ course: CourseRedraft["course"]; promptVersion: string }> {
  const [system, task] = await Promise.all([
    loadPrompt("program-system"),
    loadPrompt("course-redraft"),
  ]);
  const current = input.draft.courses[input.index];
  if (!current) throw new Error(`redraft index ${input.index} is outside the draft`);
  const instruction = input.instruction?.trim()
    ? `The learner asks: ${clean(input.instruction)}`
    : "No special request: write a stronger version of this course.";
  const prompt = renderPrompt(task.text, {
    subject: clean(input.subject),
    intake: intakeBlock(input.intake),
    number: input.index + 1,
    count: input.draft.courses.length,
    kind: current.kind,
    instruction,
    program: programBlock(input.draft),
    research_block: researchBlock(input.research),
    library: libraryBlock(input.library),
    ...budgetVars(input.depth),
    // Aim near an even share of the budget, but never above the 40 hour course limit.
    hours: Math.min(40, current.hours),
  });
  const promptVersion = versionLabel(system.version, task.version);
  const { data } = await validatedCall<CourseRedraft>(
    {
      stage: "course-redraft",
      system: system.text,
      prompt,
      promptVersion,
      model: deps.model,
      schema: await dereferenceFor("course-redraft"),
      validate: (raw) => {
        const schema = validate("course-redraft", raw);
        if (!schema.ok) return schema;
        const errors = checkCourseRedraft(schema.data.course, {
          position: input.index + 1,
          kind: current.kind,
          otherTitles: input.draft.courses.filter((_, i) => i !== input.index).map((c) => c.title),
          ...input.check,
        });
        return errors.length ? { ok: false, errors } : { ok: true, data: schema.data };
      },
    },
    generationDeps(deps),
  );
  return { course: data.course, promptVersion };
}

// ─── Replan ──────────────────────────────────────────────────────────────────

export type ReplanCallInput = {
  title: string;
  goal: string;
  depth: DraftDepth;
  completedPosition: number;
  courseCount: number;
  startedCount: number;
  /** Mastery lines and planned-tail lines, already formatted (see program-replans.ts). */
  mastery: string;
  planned: string;
  check: ReplanCheckContext;
};

export async function callReplan(
  input: ReplanCallInput,
  deps: CallDeps,
): Promise<{ plan: ProgramReplan; promptVersion: string }> {
  const [system, task] = await Promise.all([
    loadPrompt("program-system"),
    loadPrompt("program-replan"),
  ]);
  const prompt = renderPrompt(task.text, {
    title: clean(input.title),
    goal: clean(input.goal),
    completed_position: input.completedPosition,
    course_count: input.courseCount,
    started_count: input.startedCount,
    mastery: input.mastery,
    planned: input.planned,
    ...budgetVars(input.depth),
  });
  const promptVersion = versionLabel(system.version, task.version);
  const noWeak = (input.check.weakConceptNames ?? []).length === 0;
  const { data } = await validatedCall<ProgramReplan>(
    {
      stage: "program-replan",
      system: system.text,
      prompt,
      promptVersion,
      model: deps.model,
      schema: await dereferenceFor("program-replan"),
      validate: (raw) => {
        const schema = validate("program-replan", raw);
        if (!schema.ok) return schema;
        const errors = checkProgramReplan(schema.data, input.check);
        if (noWeak && schema.data.changes.length > 0) {
          errors.push("the mastery data shows no weak concepts, so return no changes");
        }
        return errors.length ? { ok: false, errors } : { ok: true, data: schema.data };
      },
    },
    generationDeps(deps),
  );
  return { plan: data, promptVersion };
}

export { analyzeProgramDraft };
