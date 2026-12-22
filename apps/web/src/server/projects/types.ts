// Type-only shapes shared by the repo fetcher, the service and the database schema.

/** One file sent to the model: kept text (secrets redacted) with its line count. */
export type BundleFile = { path: string; text: string; lineCount: number };

/** Why a file was left out of the bundle. */
export type SkipReason =
  | "secret"
  | "ignored-dir"
  | "lockfile"
  | "binary"
  | "minified"
  | "too-large"
  | "not-text"
  | "symlink"
  | "cap";

/**
 * The record of what was fetched. Paths, sizes and counts only: never file contents and never a
 * secret value.
 */
export type RepoManifest = {
  sent: { path: string; bytes: number; redactions: number }[];
  skipped: Partial<Record<SkipReason, number>>;
  redactions: number;
  sentBytes: number;
};
