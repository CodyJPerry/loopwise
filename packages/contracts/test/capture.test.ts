import { describe, expect, it } from "vitest";
import { validate } from "../src/index.js";
import { validateCapture } from "../src/capture.js";
import { capture } from "./fixtures";

describe("validateCapture (standalone, no code generation)", () => {
  it("accepts a valid payload", () => {
    expect(validateCapture(capture()).ok).toBe(true);
  });

  it("agrees with the Ajv-registered validator on rejects", () => {
    const bad = [
      { ...capture(), url: "nope" },
      { ...capture(), topic_id: "t1" },
      { ...capture(), mode: "pdf" },
      { ...capture(), captured_at: "yesterday" },
      { ...capture(), extra: true },
      null,
    ];
    for (const payload of bad) {
      const standalone = validateCapture(payload);
      expect(standalone.ok, JSON.stringify(payload)).toBe(false);
      expect(validate("capture", payload).ok).toBe(false);
    }
  });

  it("returns readable errors", () => {
    const result = validateCapture({ ...capture(), mode: "pdf" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join("\n")).toContain("/mode: must be one of");
  });
});
