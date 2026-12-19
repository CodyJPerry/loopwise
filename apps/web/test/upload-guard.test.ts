import { describe, expect, it } from "vitest";
import { UPLOAD_MAX_BYTES } from "@/lib/source-limits";
import { MAX_REQUEST_BYTES, checkUploadLength } from "@/server/upload-guard";

describe("checkUploadLength", () => {
  it("returns 411 when Content-Length is missing, empty or not a number", () => {
    for (const header of [null, "", "  ", "abc", "-5", "1.5"]) {
      expect(checkUploadLength(header)).toMatchObject({ status: 411 });
    }
  });

  it("returns 413 above the request cap, with the JSON error text", () => {
    const result = checkUploadLength(String(MAX_REQUEST_BYTES + 1));
    expect(result?.status).toBe(413);
    expect(result?.error).toContain(`${UPLOAD_MAX_BYTES / 1024 / 1024} MB`);
  });

  it("accepts a declared length within the cap", () => {
    expect(checkUploadLength("1024")).toBeNull();
    expect(checkUploadLength(String(MAX_REQUEST_BYTES))).toBeNull();
  });
});
