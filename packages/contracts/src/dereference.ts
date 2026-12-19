import $RefParser from "@apidevtools/json-schema-ref-parser";
import { SCHEMAS, schemaFileName, type SchemaId } from "./schemas";

export type JsonSchema = Record<string, unknown>;

// The package's option types do not model custom resolver names, so call it through a loose signature.
const dereferenceLoose = $RefParser.dereference.bind($RefParser) as unknown as (
  schema: unknown,
  options: unknown,
) => Promise<unknown>;

const cache = new Map<SchemaId, JsonSchema>();

/** Resolves refs from the in-memory registry instead of the file system or network. */
const registryResolver = {
  order: 1,
  canRead: /\.schema\.json$/i,
  read(file: { url: string }): string {
    const name = decodeURIComponent(file.url.split("/").pop() ?? "");
    const entry = (Object.keys(SCHEMAS) as SchemaId[]).find((id) => schemaFileName(id) === name);
    if (!entry) throw new Error(`Cannot resolve schema reference: ${file.url}`);
    return JSON.stringify(SCHEMAS[entry]);
  },
};

/**
 * Returns one self-contained schema (no `$ref`, no `$defs`, no `$id`) for passing to
 * `claude -p --json-schema`. The result is a fresh deep copy each call; mutate freely.
 */
export async function dereferenceFor(schemaId: SchemaId): Promise<JsonSchema> {
  let schema = cache.get(schemaId);
  if (!schema) {
    const source = structuredClone(SCHEMAS[schemaId]);
    const options = { resolve: { file: false, http: false, registry: registryResolver } };
    const resolved = (await dereferenceLoose(source, options)) as JsonSchema;
    // Round trip through JSON so shared (aliased) subtrees become independent copies.
    schema = JSON.parse(JSON.stringify(resolved)) as JsonSchema;
    delete schema.$defs;
    delete schema.$id;
    // The CLI validates --json-schema with its own Ajv, which does not know the 2020-12 meta-schema URI.
    delete schema.$schema;
    cache.set(schemaId, schema);
  }
  return structuredClone(schema);
}
