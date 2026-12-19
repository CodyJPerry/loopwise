// Source constants shared by the service layer and client forms. Keep this file free of
// server imports so client components can use it.
export const SOURCE_STATUSES = [
  "pending",
  "fetching",
  "needs_transcript",
  "chunking",
  "ready",
  "failed",
] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export const PASTE_TITLE_MAX = 200;
export const PASTE_TEXT_MAX = 2_000_000;
export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
export const UPLOAD_ACCEPT = [".pdf", ".md", ".markdown", ".txt", ".html", ".htm"] as const;
