import { UPLOAD_MAX_BYTES } from "@/lib/source-limits";

// Multipart framing adds a little to the file size.
export const MAX_REQUEST_BYTES = UPLOAD_MAX_BYTES + 1024 * 1024;

/**
 * Rejects uploads that do not declare a usable Content-Length (411) or declare too much (413),
 * before the body is read. Without this, a chunked request could stream an unbounded body into
 * memory through request.formData().
 */
export function checkUploadLength(
  header: string | null,
): { status: 411 | 413; error: string } | null {
  const declared = header === null || header.trim() === "" ? NaN : Number(header);
  if (!Number.isInteger(declared) || declared < 0) {
    return { status: 411, error: "Content-Length is required for uploads." };
  }
  if (declared > MAX_REQUEST_BYTES) {
    return {
      status: 413,
      error: `That file is larger than ${UPLOAD_MAX_BYTES / 1024 / 1024} MB.`,
    };
  }
  return null;
}
