import { describe, expect, it } from "vitest";
import { displayAnchor, isIdLikeLabel, passageName } from "@/lib/anchor-label";

describe("isIdLikeLabel", () => {
  it.each([
    "#tab-1",
    "#closure",
    "tab-1",
    "section_2",
    "chapter:3",
    "getting-started",
    "0f9e8d7c6b5a49382716",
    "123e4567-e89b-12d3-a456-426614174000",
    "",
    "  ",
  ])("treats %j as an id", (label) => expect(isIdLikeLabel(label)).toBe(true));

  it.each([
    "Narrowing",
    "Lexical scoping",
    "¶ 3",
    "t=12:40",
    "Page 4",
    "Node.js",
    "ES6",
    "closures",
    "css3",
    "http2",
    "es6",
    "utf8",
    "a1b2c3",
  ])("treats %j as readable", (label) => expect(isIdLikeLabel(label)).toBe(false));
});

describe("displayAnchor", () => {
  it("shows the source title and a readable anchor", () => {
    expect(displayAnchor("Narrowing", "The TypeScript Handbook")).toBe(
      "The TypeScript Handbook, Narrowing",
    );
    expect(displayAnchor("¶ 3", "Notes")).toBe("Notes, ¶ 3");
  });

  it("shows the source title alone for an id-like anchor", () => {
    expect(displayAnchor("#tab-1", "javascript.info")).toBe("javascript.info");
    expect(displayAnchor("section_2", " My Source ")).toBe("My Source");
  });

  it("has a neutral fallback when there is no title", () => {
    expect(displayAnchor("#tab-1")).toBe("this passage");
    expect(displayAnchor("Narrowing")).toBe("Narrowing");
    expect(displayAnchor("#tab-1", "  ")).toBe("this passage");
  });
});

describe("passageName", () => {
  it("numbers an id-like label and keeps a readable one", () => {
    expect(passageName("#tab-1", 0)).toBe("Passage 1");
    expect(passageName("Narrowing", 4)).toBe("Narrowing");
  });
});

describe("every place that shows a passage label goes through the helper", () => {
  it("renders reread and citation labels with displayAnchor or passageName", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const path = await import("node:path");
    const root = path.join(import.meta.dirname, "..", "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith(".tsx")) files.push(full);
      }
    };
    walk(path.join(root, "app"));
    walk(path.join(root, "components"));
    const offenders = files.filter((file) => {
      const text = readFileSync(file, "utf8");
      const showsPassage = /\b(reread|citation)\w*\.label\b|\bchunk\.anchorLabel\b/.test(text);
      return showsPassage && !/displayAnchor|passageName/.test(text);
    });
    expect(offenders.map((f) => path.relative(root, f))).toEqual([]);
    // Nothing prints a raw passage label inside JSX.
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/\{\s*(?:\w+\.)*(?:reread|citation)\w*\.label\s*\}/);
      expect(text, file).not.toMatch(/\{\s*chunk\.anchorLabel\s*\}/);
    }
  });
});
