/**
 * An error whose message is safe and useful to show the learner as-is
 * (for example "That page could not be reached"). Services throw this for expected
 * failures. Anything else is treated as a bug: logged, and replaced by a generic message.
 */
export class ServiceError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "invalid" | "conflict" | "unavailable" = "invalid",
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

/** Message used by stubs that a later task fills in. Mapped to a friendly notice in the UI. */
export const NOT_IMPLEMENTED = "not implemented";
