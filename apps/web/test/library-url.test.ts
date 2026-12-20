import { describe, expect, it } from "vitest";
import { LIBRARY_URL_MAX, canonicalLibraryUrl, libraryUrlInfo } from "@/lib/library-url";

describe("canonicalLibraryUrl", () => {
  it("lowercases the host and drops the fragment", () => {
    expect(canonicalLibraryUrl("https://Developer.MOZILLA.org/en-US/docs/Guide#closures")).toBe(
      "https://developer.mozilla.org/en-US/docs/Guide",
    );
  });

  it("drops tracking parameters but keeps real ones, sorted", () => {
    expect(
      canonicalLibraryUrl(
        "https://example.com/post?utm_source=x&b=2&ref=home&a=1&fbclid=z&gclid=q",
      ),
    ).toBe("https://example.com/post?a=1&b=2");
    expect(canonicalLibraryUrl("https://example.com/post?UTM_Medium=x")).toBe(
      "https://example.com/post",
    );
  });

  it("removes a trailing slash except on the root", () => {
    expect(canonicalLibraryUrl("https://example.com/guide/")).toBe("https://example.com/guide");
    expect(canonicalLibraryUrl("https://example.com/guide///")).toBe("https://example.com/guide");
    expect(canonicalLibraryUrl("https://example.com")).toBe("https://example.com/");
    expect(canonicalLibraryUrl("https://javascript.info/")).toBe("https://javascript.info/");
  });

  it("treats a trailing dot on the host as the same host", () => {
    expect(canonicalLibraryUrl("https://example.com./guide")).toBe("https://example.com/guide");
    expect(canonicalLibraryUrl("https://EXAMPLE.com../guide")).toBe("https://example.com/guide");
    expect(libraryUrlInfo("https://www.example.com./guide")?.domain).toBe("example.com");
  });

  it("keeps http and https as different pages", () => {
    expect(canonicalLibraryUrl("http://example.com/guide")).toBe("http://example.com/guide");
    expect(canonicalLibraryUrl("http://example.com/guide")).not.toBe(
      canonicalLibraryUrl("https://example.com/guide"),
    );
  });

  it("gives one form for the same page written several ways", () => {
    const forms = [
      "https://example.com/guide",
      "https://example.com/guide/",
      "https://EXAMPLE.com/guide?utm_source=newsletter",
      "https://example.com/guide/?utm_campaign=a#intro",
      "  https://example.com/guide  ",
    ];
    expect(new Set(forms.map(canonicalLibraryUrl)).size).toBe(1);
  });

  it("collapses YouTube forms to the watch URL", () => {
    const watch = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    for (const url of [
      "https://youtu.be/dQw4w9WgXcQ?t=42",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&utm_source=x",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    ]) {
      expect(canonicalLibraryUrl(url)).toBe(watch);
    }
  });

  it("rejects non-http(s), malformed, empty and over-long URLs", () => {
    for (const bad of [
      "",
      "   ",
      "not a url",
      "ftp://example.com/file",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "https://user:pass@example.com/",
      `https://example.com/${"a".repeat(LIBRARY_URL_MAX)}`,
    ]) {
      expect(canonicalLibraryUrl(bad)).toBeNull();
    }
  });
});

describe("libraryUrlInfo", () => {
  it("infers domain and kind without fetching", () => {
    expect(libraryUrlInfo("https://www.example.com/guide")).toEqual({
      url: "https://www.example.com/guide",
      domain: "example.com",
      kind: "article",
    });
    expect(libraryUrlInfo("https://example.com/files/Book.PDF")?.kind).toBe("pdf");
    expect(libraryUrlInfo("https://example.com/files/book.pdf?download=1")?.kind).toBe("pdf");
    expect(libraryUrlInfo("https://youtu.be/dQw4w9WgXcQ")).toMatchObject({
      kind: "youtube",
      domain: "youtube.com",
    });
  });
});
