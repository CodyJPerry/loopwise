import { describe, expect, it } from "vitest";
import javascriptPack from "../data/starter-packs/javascript.json";
import { canonicalLibraryUrl } from "@/lib/library-url";
import { starterPackEntrySchema, starterPackSchema } from "@/lib/starter-pack";

const entry = {
  url: "https://example.com/guide",
  title: "A guide",
  kind: "article",
  subjects: ["javascript"],
  note: "Good.",
};

describe("starterPackEntrySchema", () => {
  it("accepts a valid entry and normalizes its subjects", () => {
    const parsed = starterPackEntrySchema.parse({ ...entry, subjects: ["JavaScript", "Web APIs"] });
    expect(parsed.subjects).toEqual(["javascript", "web-apis"]);
  });

  it.each([
    ["a bad URL", { url: "not a url" }],
    ["a non-web URL", { url: "ftp://example.com/x" }],
    ["an empty title", { title: "   " }],
    ["an unknown kind", { kind: "podcast" }],
    ["no subjects", { subjects: [] }],
    ["more than 8 subjects", { subjects: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] }],
    ["a blank subject", { subjects: ["  "] }],
    ["a missing note", { note: undefined }],
  ])("rejects %s", (_name, over) => {
    expect(starterPackEntrySchema.safeParse({ ...entry, ...over }).success).toBe(false);
  });

  it("accepts exactly 8 subjects", () => {
    const subjects = ["a", "b", "c", "d", "e", "f", "g", "h"];
    expect(starterPackEntrySchema.safeParse({ ...entry, subjects }).success).toBe(true);
  });
});

describe("starterPackSchema", () => {
  it("needs at least one entry and a label", () => {
    expect(starterPackSchema.safeParse({ subject: "x", label: "X", entries: [] }).success).toBe(
      false,
    );
    expect(starterPackSchema.safeParse({ subject: "x", label: "", entries: [entry] }).success).toBe(
      false,
    );
  });
});

describe("the shipped JavaScript pack", () => {
  const pack = starterPackSchema.parse(javascriptPack);

  it("is valid and has the five agreed sources", () => {
    expect(pack.subject).toBe("javascript");
    expect(pack.entries.map((e) => e.url)).toEqual([
      "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide",
      "https://javascript.info/",
      "https://eloquentjavascript.net/",
      "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference",
      "https://nodejs.org/en/learn",
    ]);
  });

  it("has canonical, distinct URLs and the javascript subject on every entry", () => {
    const urls = pack.entries.map((e) => canonicalLibraryUrl(e.url));
    expect(urls).toEqual(pack.entries.map((e) => e.url));
    expect(new Set(urls).size).toBe(urls.length);
    for (const e of pack.entries) expect(e.subjects).toContain("javascript");
  });

  it("uses no dashes as punctuation in any text", () => {
    expect(JSON.stringify(javascriptPack)).not.toMatch(/[\u2013\u2014]/);
  });
});
