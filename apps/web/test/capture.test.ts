import { describe, expect, it } from "vitest";
import { validateCapture } from "contracts/capture";

const base = {
  url: "https://example.com/post",
  title: "A post",
  mode: "article" as const,
  html: "<article><p>hi</p></article>",
  text: "hi",
  captured_at: "2026-12-19T10:00:00.000Z",
};

describe("capture payload validation", () => {
  it("accepts an article capture into an existing topic", () => {
    const result = validateCapture({ ...base, topic_id: "5c1e2c0e-9b9f-4c43-8d63-0d3c8d6f1e11" });
    expect(result.ok).toBe(true);
  });

  it("accepts a selection capture into a new topic", () => {
    const { html: _html, ...selection } = base;
    const result = validateCapture({
      ...selection,
      mode: "selection",
      new_topic: { title: "Closures", depth: "learn" },
    });
    expect(result.ok).toBe(true);
  });

  it("requires exactly one of topic_id or new_topic", () => {
    expect(validateCapture({ ...base }).ok).toBe(false);
    expect(
      validateCapture({
        ...base,
        topic_id: "x",
        new_topic: { title: "T", depth: "learn" },
      }).ok,
    ).toBe(false);
  });

  it("rejects bad modes, depths and missing fields", () => {
    expect(validateCapture({ ...base, topic_id: "x", mode: "everything" }).ok).toBe(false);
    expect(validateCapture({ ...base, new_topic: { title: "T", depth: "expert" } }).ok).toBe(false);
    expect(validateCapture({ topic_id: "x" }).ok).toBe(false);
    expect(validateCapture({}).ok).toBe(false);
  });

  it("returns readable error lines", () => {
    const result = validateCapture({});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.length).toBeGreaterThan(0);
  });
});
