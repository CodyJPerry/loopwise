// Browser-safe entry point for the Chrome extension: types plus a capture payload validator that
// uses a pre-compiled (standalone) Ajv function, so nothing calls eval / new Function (MV3 CSP).
import type { ErrorObject } from "ajv";
import { formatAjvErrors } from "./errors";
import validateCompiled from "./generated/capture-validate";
import type { CapturePayload } from "./types";

export type { CapturePayload, NewTopic } from "./types";

export type CaptureValidation =
  { ok: true; data: CapturePayload } | { ok: false; errors: string[] };

export function validateCapture(data: unknown): CaptureValidation {
  if (validateCompiled(data)) return { ok: true, data: data as CapturePayload };
  const errors = (validateCompiled.errors ?? []) as ErrorObject[];
  return { ok: false, errors: formatAjvErrors(errors) };
}
