import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { formatAjvErrors } from "./errors";
import { SCHEMAS, SCHEMA_IDS, schemaFileName, type SchemaId, type SchemaTypes } from "./schemas";

export type ValidationResult<T> = { ok: true; data: T } | { ok: false; errors: string[] };

function buildAjv() {
  // All schemas are registered by $id so cross-file $refs ("concept-map.schema.json#/$defs/anchor") resolve.
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  for (const id of SCHEMA_IDS) ajv.addSchema(SCHEMAS[id]);
  return ajv;
}

let ajvInstance: ReturnType<typeof buildAjv> | undefined;
const getAjv = () => (ajvInstance ??= buildAjv());

/**
 * Validates `data` against one schema. On failure returns human-readable error lines suitable for
 * sending back to the model. Uses Ajv code generation, so call it from Node (server, worker), not
 * from the extension (use `validateCapture` from "contracts/capture" there).
 */
export function validate<K extends SchemaId>(
  schemaId: K,
  data: unknown,
): ValidationResult<SchemaTypes[K]> {
  const check = getAjv().getSchema(schemaFileName(schemaId));
  if (!check) throw new Error(`Unknown schema id: ${schemaId}`);
  if (check(data)) return { ok: true, data: data as SchemaTypes[K] };
  return { ok: false, errors: formatAjvErrors(check.errors) };
}
