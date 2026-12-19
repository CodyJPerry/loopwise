import { describe, expect, it } from "vitest";
import { mimeMatchesKind, parseYouTubeVideoId, uploadKindForFile } from "@/server/ingest/detect";
import { pickSubtitleFile } from "@/server/ingest/youtube";

const ID = "dQw4w9WgXcQ";

describe("parseYouTubeVideoId", () => {
  it.each([
    [`https://www.youtube.com/watch?v=${ID}`],
    [`https://youtube.com/watch?v=${ID}&t=42s`],
    [`https://m.youtube.com/watch?feature=share&v=${ID}`],
    [`https://music.youtube.com/watch?v=${ID}&list=PLabc`],
    [`https://youtu.be/${ID}`],
    [`https://youtu.be/${ID}?si=abc`],
    [`https://www.youtube.com/shorts/${ID}`],
    [`https://www.youtube.com/embed/${ID}`],
    [`https://www.youtube.com/live/${ID}`],
  ])("detects %s", (url) => {
    expect(parseYouTubeVideoId(url)).toBe(ID);
  });

  it.each([
    ["https://www.youtube.com/"],
    ["https://www.youtube.com/watch"],
    ["https://www.youtube.com/@somechannel"],
    ["https://www.youtube.com/playlist?list=PLabc"],
    ["https://notyoutube.com/watch?v=dQw4w9WgXcQ"],
    ["https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ"],
    ["https://www.youtube.com/watch?v=short"],
    ["javascript:alert(1)"],
    ["not a url"],
  ])("rejects %s", (url) => {
    expect(parseYouTubeVideoId(url)).toBeNull();
  });
});

describe("upload detection", () => {
  it("maps extensions to kinds, case-insensitively", () => {
    expect(uploadKindForFile("Notes.PDF")).toBe("pdf");
    expect(uploadKindForFile("a.md")).toBe("markdown");
    expect(uploadKindForFile("a.txt")).toBe("text");
    expect(uploadKindForFile("a.htm")).toBe("html");
    expect(uploadKindForFile("a.exe")).toBeNull();
    expect(uploadKindForFile("noextension")).toBeNull();
  });

  it("checks the MIME type against the extension", () => {
    expect(mimeMatchesKind("application/pdf", "pdf")).toBe(true);
    expect(mimeMatchesKind("text/html", "pdf")).toBe(false);
    expect(mimeMatchesKind("", "markdown")).toBe(true);
    expect(mimeMatchesKind("text/plain; charset=utf-8", "text")).toBe(true);
    expect(mimeMatchesKind("application/pdf", "html")).toBe(false);
  });
});

describe("pickSubtitleFile", () => {
  it("prefers the plain en track, then other English variants, then -orig", () => {
    expect(pickSubtitleFile(["a.en-orig.vtt", "a.en.vtt", "a.info.json"])).toBe("a.en.vtt");
    expect(pickSubtitleFile(["a.en-orig.vtt", "a.en-GB.vtt"])).toBe("a.en-GB.vtt");
    expect(pickSubtitleFile(["a.en-orig.vtt"])).toBe("a.en-orig.vtt");
  });

  it("returns null when there are no subtitle files", () => {
    expect(pickSubtitleFile(["a.info.json"])).toBeNull();
  });
});
