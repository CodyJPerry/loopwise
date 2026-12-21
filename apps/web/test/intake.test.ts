import { describe, expect, it } from "vitest";
import {
  PLAYLIST_NOTICE,
  canBuild,
  classifyIntake,
  intakeNotice,
  isUrlKind,
  provisionalTitle,
  shapesFor,
} from "@/lib/intake";

const ID = "dQw4w9WgXcQ";

describe("classifyIntake", () => {
  it.each([[""], ["   "], ["\n\t  \n"]])("treats %j as empty", (raw) => {
    expect(classifyIntake(raw)).toEqual({ kind: "empty" });
  });

  it.each([
    [`https://www.youtube.com/watch?v=${ID}`],
    [`https://youtu.be/${ID}`],
    [`https://youtu.be/${ID}?si=abc`],
    [`https://www.youtube.com/shorts/${ID}`],
    [`https://m.youtube.com/watch?feature=share&v=${ID}`],
    [`https://www.youtube.com/watch?v=${ID}&list=PLabc123`],
    [`https://music.youtube.com/watch?v=${ID}&list=PLabc123`],
  ])("detects a video in %s", (url) => {
    expect(classifyIntake(url)).toEqual({ kind: "youtube-video", url, videoId: ID });
  });

  it("trims surrounding whitespace and keeps the URL as typed", () => {
    expect(classifyIntake(`  https://youtu.be/${ID}\n`)).toEqual({
      kind: "youtube-video",
      url: `https://youtu.be/${ID}`,
      videoId: ID,
    });
  });

  it.each([
    ["https://www.youtube.com/playlist?list=PLabc123", "PLabc123"],
    ["https://youtube.com/playlist?list=PLabc123&si=x", "PLabc123"],
    ["https://www.youtube.com/watch?list=PLabc123", "PLabc123"],
    ["https://www.youtube.com/watch?v=short&list=PLabc123", "PLabc123"],
  ])("detects a playlist in %s", (url, listId) => {
    expect(classifyIntake(url)).toEqual({ kind: "youtube-playlist", url, listId });
  });

  it("does not call a list parameter on another host a playlist", () => {
    expect(classifyIntake("https://example.com/watch?list=PLabc123").kind).toBe("article");
  });

  it("falls back to an article for a YouTube page that is neither", () => {
    expect(classifyIntake("https://www.youtube.com/@somechannel").kind).toBe("article");
    expect(classifyIntake("https://www.youtube.com/watch?v=short").kind).toBe("article");
  });

  it.each([
    ["https://example.com/files/paper.pdf"],
    ["https://example.com/files/PAPER.PDF"],
    ["https://example.com/files/paper.pdf/"],
    ["https://example.com/files/paper.pdf?download=1#page=3"],
    // A course-looking path that ends in .pdf is still a file.
    ["https://example.com/course/syllabus.pdf"],
  ])("detects a PDF link in %s", (url) => {
    expect(classifyIntake(url)).toEqual({ kind: "pdf-link", url });
  });

  it.each([
    ["https://example.com/courses"],
    ["https://example.com/course/intro-to-go"],
    ["https://example.com/learn/curriculum/"],
    ["https://example.com/cs101/syllabus"],
    ["https://example.com/lessons/1"],
    ["https://example.com/lesson-3-closures"],
    ["https://example.com/Courses/Intro"],
  ])("flags %s as a course outline", (url) => {
    expect(classifyIntake(url)).toEqual({ kind: "course-outline", url });
  });

  it.each([
    ["https://example.com/discourse/thread"],
    ["https://example.com/coursework"],
    ["https://example.com/blog/lessonsmith"],
    // Only the path counts, not the host or the query.
    ["https://courses.example.com/blog/post"],
    ["https://example.com/blog?topic=course"],
  ])("does not flag %s as a course outline", (url) => {
    expect(classifyIntake(url)).toEqual({ kind: "article", url });
  });

  it.each([
    ["https://example.com/blog/closures-explained"],
    ["http://example.com"],
    ["https://example.com/"],
  ])("treats %s as an article", (url) => {
    expect(classifyIntake(url)).toEqual({ kind: "article", url });
  });

  it("treats a URL with other words around it as text, not a link", () => {
    expect(classifyIntake("read https://example.com/post later").kind).toBe("subject");
  });

  it.each([["ftp://example.com/file"], ["javascript:alert(1)"], ["www.example.com/post"]])(
    "does not treat %s as a web link",
    (raw) => {
      expect(classifyIntake(raw).kind).toBe("subject");
    },
  );

  it("treats text with a newline as pasted text", () => {
    expect(classifyIntake("Closures\nA closure keeps its scope.")).toEqual({
      kind: "pasted-text",
      text: "Closures\nA closure keeps its scope.",
    });
  });

  it("treats a long single line as pasted text", () => {
    const text = "word ".repeat(80).trim();
    expect(text.length).toBeGreaterThan(280);
    expect(classifyIntake(text)).toEqual({ kind: "pasted-text", text });
  });

  it("keeps a subject of exactly 200 characters and moves 201 to pasted text", () => {
    const at200 = "a".repeat(200);
    expect(classifyIntake(at200)).toEqual({ kind: "subject", subject: at200 });
    expect(classifyIntake("a".repeat(201)).kind).toBe("pasted-text");
  });

  it("classifies a short phrase as a subject and trims it", () => {
    expect(classifyIntake("  Linear algebra  ")).toEqual({
      kind: "subject",
      subject: "Linear algebra",
    });
  });
});

describe("shapesFor", () => {
  const shapes = (raw: string) => shapesFor(classifyIntake(raw));

  it("offers only a topic for a video or an article", () => {
    expect(shapes(`https://youtu.be/${ID}`)).toEqual([{ shape: "topic", available: true }]);
    expect(shapes("https://example.com/post")).toEqual([{ shape: "topic", available: true }]);
  });

  it("offers a topic and a disabled companion for a PDF link or course outline", () => {
    const expected = [
      { shape: "topic", available: true },
      { shape: "companion", available: false, note: "Coming next" },
    ];
    expect(shapes("https://example.com/a.pdf")).toEqual(expected);
    expect(shapes("https://example.com/course/intro")).toEqual(expected);
  });

  it("offers nothing buildable for a playlist", () => {
    const options = shapes("https://www.youtube.com/playlist?list=PLabc");
    expect(options).toEqual([{ shape: "companion", available: false, note: "Coming next" }]);
    expect(canBuild(classifyIntake("https://www.youtube.com/playlist?list=PLabc"))).toBe(false);
  });

  it("offers a topic for pasted text", () => {
    expect(shapes("a\nb")).toEqual([{ shape: "topic", available: true }]);
  });

  it("offers a program and a topic for a subject", () => {
    expect(shapes("Rust")).toEqual([
      { shape: "program", available: true },
      { shape: "topic", available: true },
    ]);
  });

  it("offers nothing for empty input", () => {
    expect(shapes("  ")).toEqual([]);
    expect(canBuild(classifyIntake(""))).toBe(false);
  });

  it("can build everything except empty input and playlists", () => {
    expect(canBuild(classifyIntake("Rust"))).toBe(true);
    expect(canBuild(classifyIntake("https://example.com/a.pdf"))).toBe(true);
  });
});

describe("intakeNotice and isUrlKind", () => {
  it("explains a playlist and a course outline, and nothing else", () => {
    expect(intakeNotice(classifyIntake("https://www.youtube.com/playlist?list=PLabc"))).toBe(
      PLAYLIST_NOTICE,
    );
    expect(intakeNotice(classifyIntake("https://example.com/course/x"))).toMatch(/course outline/);
    expect(intakeNotice(classifyIntake("Rust"))).toBeNull();
  });

  it("narrows the kinds that carry a URL", () => {
    expect(isUrlKind(classifyIntake("https://example.com/x"))).toBe(true);
    expect(isUrlKind(classifyIntake("Rust"))).toBe(false);
    expect(isUrlKind(classifyIntake(""))).toBe(false);
  });
});

describe("provisionalTitle", () => {
  const title = (raw: string) => provisionalTitle(classifyIntake(raw));

  it("uses the host without www plus the de-slugged last path segment", () => {
    expect(title("https://www.example.com/blog/intro-to_closures")).toBe(
      "example.com: intro to closures",
    );
  });

  it("drops page extensions, decodes escapes and skips numeric or index segments", () => {
    expect(title("https://example.com/posts/Event%20Loop.html")).toBe("example.com: Event Loop");
    expect(title("https://example.com/guide/async-await/index.html")).toBe(
      "example.com: async await",
    );
    expect(title("https://example.com/2024/05/12345")).toBe("example.com");
  });

  it("falls back to the host for a bare address", () => {
    expect(title("https://www.example.com/")).toBe("example.com");
  });

  it("survives a malformed escape", () => {
    expect(title("https://example.com/100%-sure")).toBe("example.com: 100% sure");
  });

  it("names a PDF link after its file", () => {
    expect(title("https://example.com/files/Rust_Book.pdf")).toBe("example.com: Rust Book");
  });

  it("keeps URL titles to 80 characters", () => {
    const long = title(`https://example.com/${"very-long-slug-".repeat(20)}`);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.startsWith("example.com: very long slug")).toBe(true);
    expect(long).toBe(long.trimEnd());
  });

  it("calls YouTube links by what they are", () => {
    expect(title(`https://youtu.be/${ID}`)).toBe("YouTube video");
    expect(title("https://www.youtube.com/playlist?list=PLabc")).toBe("YouTube playlist");
  });

  it("uses the first non-empty line of pasted text, at most 80 characters", () => {
    expect(title("\n  Closures   in JS \nBody text")).toBe("Closures in JS");
    expect(title(`${"x".repeat(120)}\nmore`)).toHaveLength(80);
  });

  it("uses the subject itself, up to the title limit", () => {
    expect(title("  Linear   algebra ")).toBe("Linear algebra");
    expect(title("s".repeat(200))).toHaveLength(200);
  });

  it("names a file without its folder or extension", () => {
    expect(provisionalTitle({ kind: "file", filename: "Lecture 3 notes.pdf" })).toBe(
      "Lecture 3 notes",
    );
    expect(provisionalTitle({ kind: "file", filename: "C:\\docs\\a.b.md" })).toBe("a.b");
    expect(provisionalTitle({ kind: "file", filename: "README" })).toBe("README");
  });

  it("is empty for empty input", () => {
    expect(title("")).toBe("");
  });

  it("never contains a dash used as punctuation", () => {
    const sample = [title("https://example.com/a-b-c"), title("https://example.com/")];
    for (const text of sample) expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});
