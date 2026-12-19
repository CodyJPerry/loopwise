import type { ErrorObject } from "ajv";

/**
 * Turns Ajv errors into short, human-readable lines that can be fed back to the model on retry,
 * e.g. "/concepts/2/difficulty: must be <= 5".
 */
export function formatAjvErrors(errors: readonly ErrorObject[] | null | undefined): string[] {
  if (!errors || errors.length === 0) return [];
  const lines = new Set<string>();
  for (const error of errors) {
    // "if" errors only say "must match then schema"; the real problem is reported by the inner error.
    if (error.keyword === "if") continue;
    const where = error.instancePath === "" ? "(root)" : error.instancePath;
    lines.add(`${where}: ${describe(error)}`);
  }
  return [...lines];
}

function describe(error: ErrorObject): string {
  const params = error.params as Record<string, unknown>;
  switch (error.keyword) {
    case "additionalProperties":
      return `unexpected property "${String(params.additionalProperty)}"`;
    case "required":
      return `missing required property "${String(params.missingProperty)}"`;
    case "enum":
      return `must be one of ${JSON.stringify(params.allowedValues)}`;
    case "const":
      return `must be ${JSON.stringify(params.allowedValue)}`;
    default:
      return error.message ?? `failed "${error.keyword}" check`;
  }
}
