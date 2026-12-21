// The validate-and-retry loop shared by every generation stage:
//   call -> Ajv (schemas/) -> semantic checks (packages/contracts) -> one retry with the error
//   list appended -> return data. Every call, good or bad, is recorded through `record`.
//
// All stages send the SAME --json-schema: an envelope with one property per stage. The CLI turns
// the schema into a tool definition, and tools sit before the system prompt in the cache prefix,
// so a different schema per stage would make every stage miss the cached chunk block (measured:
// 0 cache-read tokens with a changed schema, ~99% cached with the same one).
import { dereferenceFor, validate, type SchemaId, type SchemaTypes } from "contracts";
import { LlmError } from "./errors";
import type { LoadedPrompt } from "./prompts";
import type { JsonSchema, LlmClient, LlmRequest, LlmResponse, LlmUsage } from "./types";
import { ZERO_USAGE } from "./types";

export const ENVELOPE_KEYS = {
  "concept-map": "concept_map",
  "learning-path": "learning_path",
  quiz: "quiz",
  // Added for mastery gates. Appending a slot changes the envelope bytes once, so the first call
  // per topic afterwards rewrites the CLI cache; later calls hit it again (docs/PROMPTS.md).
  "study-guide": "study_guide",
  // Lessons milestone: the module's reading before any testing ({ lessons: [...] }).
  lessons: "lessons",
} as const satisfies Partial<Record<SchemaId, string>>;

export type GenerationSchemaId = keyof typeof ENVELOPE_KEYS;

let envelopePromise: Promise<JsonSchema> | undefined;

/** One self-contained schema for all generation stages. Built once; identical bytes every call. */
export function generationEnvelopeSchema(): Promise<JsonSchema> {
  envelopePromise ??= (async () => {
    const properties: Record<string, JsonSchema> = {};
    for (const [schemaId, key] of Object.entries(ENVELOPE_KEYS)) {
      properties[key] = {
        ...(await dereferenceFor(schemaId as GenerationSchemaId)),
        description: `Fill only when the task asks for ${key}.`,
      };
    }
    return {
      type: "object",
      additionalProperties: false,
      minProperties: 1,
      maxProperties: 1,
      properties,
    };
  })().catch((error) => {
    envelopePromise = undefined;
    throw error;
  });
  return envelopePromise;
}

/** One row of the `generations` log, before database ids are attached. */
export type AttemptRecord = {
  stage: string;
  promptVersion: string;
  model: string;
  attempt: number;
  usage: LlmUsage;
  estCostUsd: number | null;
  sessionId: string | null;
  latencyMs: number;
  validationOk: boolean;
  validationErrors: string[];
};

export type RecordAttempt = (record: AttemptRecord) => Promise<void>;

export type GenerationSpec<K extends GenerationSchemaId> = {
  /** Log label, e.g. "concept-map", "concept-map-section-2", "quiz". */
  stage: string;
  schemaId: K;
  system: string;
  prompt: string;
  promptVersion: string;
  /**
   * Set when the topic's source is a course outline: appended to the user message only. The system
   * prompt and the schema are untouched, so the cached chunk block still hits.
   */
  outlineNote?: LoadedPrompt | null;
  model: string;
  /** Fix fields we own before checking (for example force `depth` to the topic's depth). */
  normalize?: (data: SchemaTypes[K]) => SchemaTypes[K];
  /** Semantic checks; return retry-ready error strings (empty = OK). */
  check: (data: SchemaTypes[K]) => string[];
  /**
   * Slower checks that run after Ajv (for example running code challenges in the sandbox). Their
   * errors join `check`'s in the one retry. Throwing (not returning errors) fails the stage: use
   * that for infrastructure faults, which the model cannot fix.
   */
  verify?: (data: SchemaTypes[K]) => Promise<string[]>;
};

export type GenerationDeps = { client: LlmClient; record: RecordAttempt };

export const MAX_ATTEMPTS = 2;

/** Output failed validation on every attempt. Not retryable by the job queue. */
export class GenerationValidationError extends Error {
  constructor(
    readonly stage: string,
    readonly errors: string[],
  ) {
    super(`${stage} output failed validation ${MAX_ATTEMPTS} times: ${errors.join("; ")}`);
    this.name = "GenerationValidationError";
  }

  get learnerMessage(): string {
    const shown = this.errors.slice(0, 3).join("; ");
    const more = this.errors.length > 3 ? ` (and ${this.errors.length - 3} more)` : "";
    return `Claude's ${this.stage} did not pass validation after a retry: ${shown}${more}. Try generating again.`;
  }
}

export type ValidationOutcome<T> = { ok: true; data: T } | { ok: false; errors: string[] };

async function validateEnvelope<K extends GenerationSchemaId>(
  spec: GenerationSpec<K>,
  raw: unknown,
): Promise<ValidationOutcome<SchemaTypes[K]>> {
  const key = ENVELOPE_KEYS[spec.schemaId];
  const envelope = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  if (!(key in envelope)) {
    const got = Object.keys(envelope).join(", ") || "nothing";
    return { ok: false, errors: [`put the result in the '${key}' property (got ${got})`] };
  }
  const schemaResult = validate(spec.schemaId, envelope[key]);
  if (!schemaResult.ok) return schemaResult;
  const data = spec.normalize ? spec.normalize(schemaResult.data) : schemaResult.data;
  const errors = [...spec.check(data), ...(spec.verify ? await spec.verify(data) : [])];
  return errors.length ? { ok: false, errors } : { ok: true, data };
}

export function retryPrompt(original: string, previousOutput: unknown, errors: string[]): string {
  return [
    original,
    "",
    "## Your previous answer was rejected",
    "",
    "Your previous answer was:",
    "",
    "```json",
    JSON.stringify(previousOutput),
    "```",
    "",
    "It failed these checks:",
    "",
    ...errors.map((e) => `- ${e}`),
    "",
    "Return a complete corrected answer that fixes every listed problem and keeps everything else that was right.",
  ].join("\n");
}

export type ValidatedCallSpec<T> = {
  stage: string;
  system: string;
  prompt: string;
  promptVersion: string;
  model: string;
  schema: JsonSchema;
  timeoutMs?: number;
  /** Built-in CLI tools for this call. Only the program research call sets it. */
  tools?: LlmRequest["tools"];
  /** Ajv + semantic validation of the raw structured output (may be async, e.g. sandbox runs). */
  validate: (raw: unknown) => ValidationOutcome<T> | Promise<ValidationOutcome<T>>;
};

/**
 * The loop itself, for any schema: call, validate, retry once with the errors appended, record
 * every call. Throws LlmError (CLI or API failure) or GenerationValidationError (two invalid outputs).
 */
export async function validatedCall<T>(
  spec: ValidatedCallSpec<T>,
  deps: GenerationDeps,
): Promise<{ data: T; response: LlmResponse; attempts: number }> {
  let prompt = spec.prompt;
  let lastErrors: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const base = {
      stage: spec.stage,
      promptVersion: spec.promptVersion,
      model: spec.model,
      attempt,
    };
    let response: LlmResponse;
    try {
      response = await deps.client.generate({
        system: spec.system,
        prompt,
        schema: spec.schema,
        model: spec.model,
        timeoutMs: spec.timeoutMs,
        ...(spec.tools ? { tools: spec.tools } : {}),
      });
    } catch (error) {
      const message = error instanceof LlmError ? error.message : String(error);
      await deps.record({
        ...base,
        usage: ZERO_USAGE,
        estCostUsd: null,
        sessionId: null,
        latencyMs: 0,
        validationOk: false,
        validationErrors: [`call failed: ${message}`],
      });
      throw error;
    }

    const outcome = await spec.validate(response.data);
    await deps.record({
      ...base,
      usage: response.usage,
      estCostUsd: response.estCostUsd,
      sessionId: response.sessionId,
      latencyMs: response.latencyMs,
      validationOk: outcome.ok,
      validationErrors: outcome.ok ? [] : outcome.errors,
    });
    if (outcome.ok) return { data: outcome.data, response, attempts: attempt };

    lastErrors = outcome.errors;
    prompt = retryPrompt(spec.prompt, response.data, outcome.errors);
  }
  throw new GenerationValidationError(spec.stage, lastErrors);
}

/** One generation stage through the shared envelope schema (see the header comment). */
export async function generateValidated<K extends GenerationSchemaId>(
  spec: GenerationSpec<K>,
  deps: GenerationDeps,
): Promise<{ data: SchemaTypes[K]; response: LlmResponse; attempts: number }> {
  return validatedCall(
    {
      stage: spec.stage,
      system: spec.system,
      prompt: spec.outlineNote ? `${spec.prompt}\n\n${spec.outlineNote.text}` : spec.prompt,
      promptVersion: spec.outlineNote
        ? `${spec.promptVersion}+${spec.outlineNote.version}`
        : spec.promptVersion,
      model: spec.model,
      schema: await generationEnvelopeSchema(),
      validate: (raw) => validateEnvelope(spec, raw),
    },
    deps,
  );
}
