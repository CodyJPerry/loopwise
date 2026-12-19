import { describe, expect, it } from "vitest";
import { originalUrl } from "@/lib/original-link";

describe("originalUrl", () => {
  const yt = { type: "youtube", url: "https://www.youtube.com/watch?v=iG9CE55wbtY" };
  const article = { type: "article", url: "https://developer.mozilla.org/docs/Closures" };

  it("adds t=<seconds>s to YouTube watch URLs, keeping v", () => {
    expect(originalUrl(yt, { kind: "time", value: "210" })).toBe(
      "https://www.youtube.com/watch?v=iG9CE55wbtY&t=210s",
    );
  });

  it("works for youtu.be links too", () => {
    expect(
      originalUrl({ type: "youtube", url: "https://youtu.be/abc" }, { kind: "time", value: "5" }),
    ).toBe("https://youtu.be/abc?t=5s");
  });

  it("uses the heading id as the fragment for web pages", () => {
    expect(originalUrl(article, { kind: "heading", value: "practical_closures" })).toBe(
      "https://developer.mozilla.org/docs/Closures#practical_closures",
    );
  });

  it("falls back to the plain URL for paragraph anchors and no anchor", () => {
    expect(originalUrl(article, { kind: "paragraph", value: "7" })).toBe(article.url);
    expect(originalUrl(article)).toBe(article.url);
  });

  it("returns null when there is no usable http(s) URL", () => {
    expect(originalUrl({ type: "pdf", url: null }, { kind: "page", value: "3" })).toBeNull();
    expect(originalUrl({ type: "article", url: "javascript:alert(1)" })).toBeNull();
    expect(originalUrl({ type: "article", url: "not a url" })).toBeNull();
  });
});
