import { validateCapture } from "contracts/capture";
import { describe, expect, it } from "vitest";
import {
  buildPayload,
  defaultMode,
  modeOptions,
  preparePayload,
  resultForMode,
} from "../src/lib/payload";
import type { CaptureResult } from "../src/lib/types";
import { CAPTURED_AT, snapshot } from "./fixtures";

const existing = { kind: "existing", topicId: "topic-1" } as const;
const fresh = { kind: "new", title: "  JavaScript closures  ", depth: "master" } as const;

function available(snap: ReturnType<typeof snapshot>) {
  return modeOptions(snap)
    .filter((option) => option.available)
    .map((option) => option.mode);
}

describe("modeOptions and defaultMode", () => {
  it("offers Article and Full text on a normal page and defaults to Article", () => {
    const snap = snapshot();
    expect(available(snap)).toEqual(["article", "fulltext"]);
    expect(defaultMode(snap)).toBe("article");
  });

  it("offers and preselects Selection when text is highlighted", () => {
    const snap = snapshot({ selectionText: "  A closure is the combination of a function  " });
    expect(available(snap)).toEqual(["article", "selection", "fulltext"]);
    expect(defaultMode(snap)).toBe("selection");
    expect(modeOptions(snap)[1]?.hint).toMatch(/8 words/);
  });

  it("ignores a whitespace-only selection", () => {
    expect(defaultMode(snapshot({ selectionText: " \n\t " }))).toBe("article");
  });

  it("falls back to Full text when Readability returns null", () => {
    const snap = snapshot({ article: null });
    expect(available(snap)).toEqual(["fulltext"]);
    expect(defaultMode(snap)).toBe("fulltext");
    expect(modeOptions(snap)[0]?.hint).toMatch(/Try Full text/);
  });

  it("explains a Readability crash in the Article hint", () => {
    const snap = snapshot({
      article: null,
      articleError: "Readability failed on this page (boom).",
    });
    expect(modeOptions(snap)[0]?.hint).toBe("Readability failed on this page (boom).");
  });

  it("returns null when nothing can be captured", () => {
    expect(defaultMode(snapshot({ article: null, fullText: "  " }))).toBeNull();
  });
});

describe("resultForMode", () => {
  it("article mode carries Readability html, text and title", () => {
    const outcome = resultForMode(snapshot(), "article");
    expect(outcome).toEqual({
      ok: true,
      result: {
        mode: "article",
        title: "Closures",
        url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Closures",
        siteName: "MDN Web Docs",
        html: expect.stringContaining("lexical_scoping"),
        text: "Lexical scoping\nA closure is...",
      },
    });
  });

  it("prefers Readability's site name over the meta tag", () => {
    const snap = snapshot();
    snap.article = { ...snap.article!, siteName: "MDN" };
    const outcome = resultForMode(snap, "article");
    expect(outcome.ok && outcome.result.siteName).toBe("MDN");
  });

  it("selection mode has no html and trims the text", () => {
    const outcome = resultForMode(snapshot({ selectionText: "  picked text \n" }), "selection");
    expect(outcome).toEqual({
      ok: true,
      result: expect.objectContaining({
        mode: "selection",
        text: "picked text",
        title: "Closures - JavaScript | MDN",
      }),
    });
    expect(outcome.ok && "html" in outcome.result).toBe(false);
  });

  it("fails clearly for unavailable modes", () => {
    expect(resultForMode(snapshot({ article: null }), "article")).toEqual({
      ok: false,
      message: expect.stringMatching(/Full text/),
    });
    expect(resultForMode(snapshot(), "selection")).toEqual({
      ok: false,
      message: "No text is selected on the page.",
    });
    expect(resultForMode(snapshot({ fullText: "" }), "fulltext").ok).toBe(false);
  });

  it("uses the URL as a title when the page has none", () => {
    const outcome = resultForMode(snapshot({ title: "  " }), "fulltext");
    expect(outcome.ok && outcome.result.title).toBe(snapshot().url);
  });
});

describe("buildPayload", () => {
  const article: CaptureResult = {
    mode: "article",
    title: "Closures",
    url: "https://example.com/closures",
    siteName: "Example",
    html: "<p>Closures</p>",
    text: "Closures",
  };

  it("builds a schema-valid article payload for an existing topic", () => {
    const payload = buildPayload(article, existing, CAPTURED_AT);
    expect(payload).toEqual({
      topic_id: "topic-1",
      url: "https://example.com/closures",
      title: "Closures",
      site_name: "Example",
      mode: "article",
      html: "<p>Closures</p>",
      text: "Closures",
      captured_at: "2026-12-19T10:00:00.000Z",
    });
    expect(validateCapture(payload).ok).toBe(true);
  });

  it("builds a new_topic payload with a trimmed title and no topic_id", () => {
    const payload = buildPayload(article, fresh, CAPTURED_AT);
    expect(payload.new_topic).toEqual({ title: "JavaScript closures", depth: "master" });
    expect(payload).not.toHaveProperty("topic_id");
    expect(validateCapture(payload).ok).toBe(true);
  });

  it("never sends html outside article mode and omits an empty site name", () => {
    const payload = buildPayload(
      { ...article, mode: "selection", siteName: null, html: "<p>stale</p>" },
      existing,
      CAPTURED_AT,
    );
    expect(payload).not.toHaveProperty("html");
    expect(payload).not.toHaveProperty("site_name");
    expect(validateCapture(payload).ok).toBe(true);
  });

  it("truncates an overlong page title to the schema limit", () => {
    const payload = buildPayload({ ...article, title: "x".repeat(900) }, existing, CAPTURED_AT);
    expect(payload.title).toHaveLength(500);
  });

  it("gives YouTube pages with no DOM text a stand-in text", () => {
    const payload = buildPayload(
      {
        mode: "fulltext",
        title: "A talk",
        url: "https://youtu.be/dQw4w9WgXcQ",
        siteName: "YouTube",
        text: "",
      },
      existing,
      CAPTURED_AT,
    );
    expect(payload.text).toBe("A talk");
    expect(validateCapture(payload).ok).toBe(true);
  });
});

describe("preparePayload", () => {
  const fulltext: CaptureResult = {
    mode: "fulltext",
    title: "Page",
    url: "https://example.com/",
    siteName: null,
    text: "Body text",
  };

  it("returns the validated payload", () => {
    const prepared = preparePayload(fulltext, existing, CAPTURED_AT);
    expect(prepared.ok && prepared.payload.mode).toBe("fulltext");
  });

  it("asks for a title when the new topic title is blank", () => {
    expect(
      preparePayload(fulltext, { kind: "new", title: "  ", depth: "learn" }, CAPTURED_AT),
    ).toEqual({
      ok: false,
      errors: ["Give the new topic a title."],
    });
  });

  it("asks for a topic when none is chosen", () => {
    expect(preparePayload(fulltext, { kind: "existing", topicId: "" }, CAPTURED_AT)).toEqual({
      ok: false,
      errors: ["Pick a topic."],
    });
  });

  it("explains text over the 5,000,000 character cap", () => {
    const prepared = preparePayload(
      { ...fulltext, text: "a".repeat(5_000_001) },
      existing,
      CAPTURED_AT,
    );
    expect(prepared.ok).toBe(false);
    if (!prepared.ok)
      expect(prepared.errors).toContain(
        "The captured text is over 5,000,000 characters. Try Selection.",
      );
  });

  it("explains html over the cap in article mode", () => {
    const prepared = preparePayload(
      { ...fulltext, mode: "article", html: "a".repeat(5_000_001) },
      existing,
      CAPTURED_AT,
    );
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) expect(prepared.errors.join(" ")).toMatch(/article HTML is over/);
  });

  it("refuses a payload over the server's 5 MB byte limit even when each field fits the schema", () => {
    const prepared = preparePayload(
      { ...fulltext, mode: "article", html: "a".repeat(3_000_000), text: "b".repeat(3_000_000) },
      existing,
      CAPTURED_AT,
    );
    expect(prepared).toEqual({
      ok: false,
      errors: [
        "This capture is over the 5 MB limit Loopwise accepts. Try Selection for a part of it.",
      ],
    });
  });

  it("counts bytes, not characters, against the limit", () => {
    // 2,000,000 three-byte characters: well under the character cap, over 5 MB in UTF-8.
    const prepared = preparePayload(
      { ...fulltext, text: "\u20ac".repeat(2_000_000) },
      existing,
      CAPTURED_AT,
    );
    expect(prepared.ok).toBe(false);
  });

  it("reports schema errors for an article without html", () => {
    const prepared = preparePayload({ ...fulltext, mode: "article" }, existing, CAPTURED_AT);
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) expect(prepared.errors.join(" ")).toMatch(/html/);
  });
});
