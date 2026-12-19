import { describe, expect, it } from "vitest";
import {
  checkPageAccess,
  isYouTubeVideoUrl,
  normalizeAppUrl,
  originPattern,
  topicPageUrl,
} from "../src/lib/urls";

const noFiles = { fileAccessAllowed: false };

describe("checkPageAccess", () => {
  it.each([
    "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Closures",
    "http://example.com/",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  ])("allows ordinary web pages: %s", (url) => {
    expect(checkPageAccess(url, noFiles)).toEqual({ ok: true });
  });

  it.each([
    "chrome://extensions",
    "chrome://newtab/",
    "edge://settings",
    "about:blank",
    "chrome-extension://abcdef/popup.html",
    "devtools://devtools/bundled/inspector.html",
    "view-source:https://example.com/",
    "data:text/html,<p>hi</p>",
    "javascript:void(0)",
  ])("refuses browser and special pages: %s", (url) => {
    const access = checkPageAccess(url, noFiles);
    expect(access.ok).toBe(false);
  });

  it.each([
    "https://chromewebstore.google.com/detail/foo/abc",
    "https://chrome.google.com/webstore/detail/foo/abc",
  ])("refuses the Chrome Web Store: %s", (url) => {
    const access = checkPageAccess(url, noFiles);
    expect(access).toEqual({
      ok: false,
      reason: "Chrome does not let extensions read the Web Store.",
    });
  });

  it("does not treat other chrome.google.com pages as the Web Store", () => {
    expect(checkPageAccess("https://chrome.google.com/intl/en/chrome/", noFiles)).toEqual({
      ok: true,
    });
  });

  it("refuses view-source with a specific message", () => {
    const access = checkPageAccess("view-source:https://example.com/", noFiles);
    expect(access.ok === false && access.reason).toMatch(/Source views/);
  });

  it("needs the file URL toggle for file:// pages", () => {
    const blocked = checkPageAccess("file:///Users/me/notes.html", noFiles);
    expect(blocked.ok === false && blocked.reason).toMatch(/Allow access to file URLs/);
    expect(checkPageAccess("file:///Users/me/notes.html", { fileAccessAllowed: true })).toEqual({
      ok: true,
    });
  });

  it("refuses missing or malformed URLs", () => {
    expect(checkPageAccess(undefined, noFiles).ok).toBe(false);
    expect(checkPageAccess("", noFiles).ok).toBe(false);
    expect(checkPageAccess("not a url", noFiles).ok).toBe(false);
  });

  it("refuses unknown schemes", () => {
    expect(checkPageAccess("ftp://example.com/file.txt", noFiles).ok).toBe(false);
  });
});

describe("isYouTubeVideoUrl", () => {
  it.each([
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
    "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/watch?list=PL123&v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ?t=10",
    "https://www.youtube.com/shorts/abcDEF12345",
  ])("detects video URLs: %s", (url) => {
    expect(isYouTubeVideoUrl(url)).toBe(true);
  });

  it.each([
    "https://www.youtube.com/",
    "https://www.youtube.com/@somechannel",
    "https://www.youtube.com/results?search_query=closures",
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/watch",
    "https://youtu.be/",
    "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "not a url",
  ])("ignores non-video URLs: %s", (url) => {
    expect(isYouTubeVideoUrl(url)).toBe(false);
  });
});

describe("normalizeAppUrl", () => {
  it("accepts the default address without a permission request", () => {
    expect(normalizeAppUrl(" http://127.0.0.1:3737/ ")).toEqual({
      ok: true,
      appUrl: "http://127.0.0.1:3737",
      origin: "http://127.0.0.1:3737",
      needsPermission: false,
    });
    expect(normalizeAppUrl("http://localhost:3737").ok).toBe(true);
  });

  it("strips paths and flags other local ports as needing permission", () => {
    expect(normalizeAppUrl("http://localhost:4000/topics/abc")).toEqual({
      ok: true,
      appUrl: "http://localhost:4000",
      origin: "http://localhost:4000",
      needsPermission: true,
    });
  });

  it.each([
    ["", /Enter the address/],
    ["127.0.0.1:3737", /not a valid address|http:\/\//],
    ["https://127.0.0.1:3737", /http:\/\//],
    ["http://example.com:3737", /127\.0\.0\.1 or localhost/],
    ["http://192.168.1.5:3737", /127\.0\.0\.1 or localhost/],
  ])("rejects %j", (input, reason) => {
    const check = normalizeAppUrl(input);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(reason);
  });

  it("builds match patterns and topic links", () => {
    expect(originPattern("http://localhost:4000")).toBe("http://localhost:4000/*");
    expect(topicPageUrl("http://127.0.0.1:3737", "a b")).toBe("http://127.0.0.1:3737/topics/a%20b");
  });
});
