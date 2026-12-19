// Rubric grading of one written answer. Small, self-contained calls (item, rubric, answer and the
// text of the item's cited chunks only), so no topic cache prefix is needed. Output is validated
// against schemas/grading-result.schema.json plus semantic checks, with one retry.
import { dereferenceFor, validate, type GradingResult, type QuizItem } from "contracts";
import {
  buildCatalog,
  renderChunkBlock,
  type CatalogChunkInput,
  type CatalogSourceInput,
} from "./chunks-block";
import { validatedCall, type GenerationDeps, type ValidationOutcome } from "./generate";
import { loadPrompt } from "./prompts";
import type { RunStatus } from "runner";
import type { JsonSchema } from "./types";

export type GradingInput = {
  item: QuizItem;
  answer: string;
  /** Rows for the item's cited chunks (anchors hold chunk uuids) and their sources. */
  chunks: readonly CatalogChunkInput[];
  sources: readonly CatalogSourceInput[];
  model: string;
  timeoutMs?: number;
};

/** The grading result with `reread` pointing at a chunk uuid instead of a short id. */
export type ModelGrade = Omit<GradingResult, "reread"> & {
  reread?: { chunkId: string; label: string };
};

let gradingSchema: Promise<JsonSchema> | undefined;
const getGradingSchema = () => (gradingSchema ??= dereferenceFor("grading-result"));

/** Neutralises our own delimiter tags inside learner text so it cannot close or open them. */
const escapeTags = (text: string) =>
  text.replaceAll(/<(\/?)(learner_answer|learner_code)/gi, "<$1 $2");

/** Hidden test results the app computed for a code challenge submission (graders see a summary). */
export type CodeTestSummary = {
  passed: number;
  total: number;
  /** The sandbox status: ok, error (did not load), timeout, memory or too_much_output. */
  status: RunStatus;
  /** The first failing hidden test, numbered from 1 ("hidden test 2 of 5"). */
  firstFailure?: { number: number; expected?: unknown; got?: unknown; error?: string };
};

/** Extra context for grading a code challenge's explanation. */
export type CodeGradingContext = { code: string; tests: CodeTestSummary };

const MAX_SHOWN_VALUE = 300;
const showValue = (value: unknown) => {
  const text = value === undefined ? "nothing" : JSON.stringify(value);
  return text.length > MAX_SHOWN_VALUE ? `${text.slice(0, MAX_SHOWN_VALUE)}...` : text;
};

export function describeTestSummary(tests: CodeTestSummary): string {
  const lines = [`Hidden tests passed: ${tests.passed} of ${tests.total}.`];
  if (tests.status !== "ok") {
    const why: Record<RunStatus, string> = {
      ok: "",
      error: "the code did not load (syntax error or the function is missing)",
      timeout: "the run was stopped for taking too long (possible infinite loop)",
      memory: "the run was stopped for using too much memory",
      too_much_output: "the run was stopped for printing too much output",
    };
    lines.push(`The run did not finish normally: ${why[tests.status]}.`);
  }
  const f = tests.firstFailure;
  if (f) {
    lines.push(
      f.error
        ? `First failure, hidden test ${f.number}: ${f.error}`
        : `First failure, hidden test ${f.number}: expected ${showValue(f.expected)}, got ${showValue(f.got)}.`,
    );
  }
  return lines.join("\n");
}

function codeSections(item: QuizItem, context: CodeGradingContext): string[] {
  const lang = item.code?.language ?? "";
  return [
    "## Reference solution",
    "",
    "```" + lang,
    item.code?.solution ?? "",
    "```",
    "",
    "## Learner's code",
    "",
    `<learner_code>\n${escapeTags(context.code)}\n</learner_code>`,
    "",
    "## Hidden test results",
    "",
    describeTestSummary(context.tests),
    "",
  ];
}

export function buildGradingPrompt(
  item: QuizItem,
  answer: string,
  chunkBlock: string,
  code?: CodeGradingContext,
): string {
  return [
    "## Question",
    "",
    `Kind: ${item.kind}`,
    `Concepts tested: ${item.concepts.join(", ")}`,
    "",
    item.prompt,
    "",
    "## Model answer",
    "",
    item.answer,
    "",
    "## Rubric",
    "",
    `- full: ${item.rubric.full}`,
    `- partial: ${item.rubric.partial}`,
    `- wrong: ${item.rubric.wrong}`,
    "",
    "## Source chunks the question cites",
    "",
    chunkBlock,
    "",
    ...(code ? codeSections(item, code) : []),
    code ? "## Learner's explanation of why the code works" : "## Learner's answer",
    "",
    `<learner_answer>\n${escapeTags(answer)}\n</learner_answer>`,
  ].join("\n");
}

/** Semantic checks Ajv cannot do: slugs belong to the item, reread cites a provided chunk. */
export function checkGrade(
  grade: GradingResult,
  conceptSlugs: readonly string[],
  chunkIds: readonly string[],
): string[] {
  const errors: string[] = [];
  for (const field of ["concepts_shown", "concepts_missed"] as const) {
    for (const slug of grade[field]) {
      if (!conceptSlugs.includes(slug)) {
        errors.push(
          `${field} has '${slug}', which is not a tested concept; use only ${conceptSlugs.join(", ")}`,
        );
      }
    }
  }
  if (grade.reread && !chunkIds.includes(grade.reread.chunk_id)) {
    errors.push(
      `reread cites unknown chunk ${grade.reread.chunk_id}; valid ids are ${chunkIds.join(", ")}`,
    );
  }
  return errors;
}

export async function gradeWrittenAnswer(
  input: GradingInput & { code?: CodeGradingContext },
  deps: GenerationDeps,
): Promise<ModelGrade> {
  const catalog = buildCatalog(input.sources, input.chunks);
  const shortIds = catalog.chunks.map((c) => c.shortId);
  const [system, schema] = await Promise.all([loadPrompt("grading"), getGradingSchema()]);

  const validateGrade = (raw: unknown): ValidationOutcome<GradingResult> => {
    const result = validate("grading-result", raw);
    if (!result.ok) return result;
    const errors = checkGrade(result.data, input.item.concepts, shortIds);
    return errors.length ? { ok: false, errors } : { ok: true, data: result.data };
  };

  const { data } = await validatedCall(
    {
      stage: "grading",
      system: system.text,
      prompt: buildGradingPrompt(input.item, input.answer, renderChunkBlock(catalog), input.code),
      promptVersion: system.version,
      model: input.model,
      schema,
      timeoutMs: input.timeoutMs,
      validate: validateGrade,
    },
    deps,
  );

  const { reread, ...rest } = data;
  if (!reread) return rest;
  const chunk = catalog.byShortId.get(reread.chunk_id)!;
  // Our own label, not the model's copy, so citations always match the reader.
  return { ...rest, reread: { chunkId: chunk.id, label: chunk.anchorLabel } };
}

export type CodeExplanationInput = Omit<GradingInput, "answer"> & {
  /** The learner's explanation of why the code works (what the rubric grades). */
  explanation: string;
  /** The learner's submitted code. */
  code: string;
  /** Hidden test results from the sandbox, computed by the caller. */
  tests: CodeTestSummary;
};

/**
 * Grades the explanation of a code_challenge submission with the rubric grader (stage "grading",
 * same schema, checks and retry as written answers). The grader sees the learner's code, the
 * reference solution and the test summary as context, but scores only the explanation; the caller
 * combines this score with the test fraction (score formula in the code challenges plan).
 */
export function gradeCodeExplanation(
  input: CodeExplanationInput,
  deps: GenerationDeps,
): Promise<ModelGrade> {
  if (input.item.kind !== "code_challenge" || !input.item.code) {
    throw new Error("gradeCodeExplanation needs a code_challenge item with its code object");
  }
  const { explanation, code, tests, ...rest } = input;
  return gradeWrittenAnswer({ ...rest, answer: explanation, code: { code, tests } }, deps);
}
