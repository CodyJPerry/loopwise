import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { chunkPieces } from "@/server/chunking/chunk";
import { markdownToPieces } from "@/server/chunking/markdown";
import { htmlToMarkdown } from "@/server/ingest/html";
import { extractPdfPages, pagesToPieces, splitPdfPages } from "@/server/ingest/pdf";

const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");

describe("htmlToMarkdown", () => {
  const page = htmlToMarkdown(fixture("article.html"), "https://docs.example.com/closures");

  it("keeps the article headings and drops navigation and footer", () => {
    expect(page.markdown).toContain("## Lexical scoping");
    expect(page.markdown).toContain("## Practical closures");
    expect(page.markdown).toContain("## Common mistakes");
    expect(page.markdown).not.toContain("Log in");
    expect(page.markdown).not.toContain("All rights reserved");
  });

  it("flattens links inside headings and keeps code as a fenced block", () => {
    expect(page.markdown).not.toContain("[Lexical scoping]");
    expect(page.markdown).toMatch(/```\nfunction makeCounter\(\) \{/);
  });

  it("collects real heading ids and uses them as anchors", () => {
    expect(page.headingIds.get("lexical scoping")).toEqual(["lexical-scoping"]);
    const anchors = markdownToPieces(page.markdown, { headingIds: page.headingIds }).map(
      (p) => p.anchor.value,
    );
    expect(anchors).toContain("lexical-scoping");
    expect(anchors).toContain("practical-closures");
    // "Common mistakes" had no id on the page, so it falls back to a slug.
    expect(anchors).toContain("common-mistakes");
  });

  it("ignores the id of a wrapping tab or section, so no container id becomes an anchor", () => {
    const tabbed = htmlToMarkdown(
      `<html><body><main><div id="tab-1"><h2>Getting started with variables</h2><p>${"A variable names a value. ".repeat(12)}</p></div><div id="tab-2"><h2 id="loops">Loops</h2><p>${"A loop repeats work. ".repeat(12)}</p></div></main></body></html>`,
      "https://docs.example.com/tour",
    );
    expect(tabbed.headingIds.has("getting started with variables")).toBe(false);
    expect(tabbed.headingIds.get("loops")).toEqual(["loops"]);
    const labels = markdownToPieces(tabbed.markdown, { headingIds: tabbed.headingIds }).map(
      (p) => p.anchor.label,
    );
    expect(labels).toContain("Getting started with variables");
    expect(labels.join(" ")).not.toContain("tab-");
  });

  it("reads the page title", () => {
    expect(page.title).toMatch(/Understanding Closures/);
  });

  it("fails clearly on a page with no text", () => {
    expect(() => htmlToMarkdown("<html><body><div></div></body></html>")).toThrow(
      /No readable text/,
    );
  });
});

describe("pdf pages", () => {
  const raw = fixture("pdftotext-output.txt");

  it("splits on form feed and ignores the trailing one", () => {
    expect(splitPdfPages(raw)).toHaveLength(5);
  });

  it("collapses layout padding", () => {
    expect(splitPdfPages(raw)[0]).toContain("Chapter 1 Memory and scope");
    expect(splitPdfPages(raw)[0]).toContain("Values are stored in frames");
  });

  it("anchors pages by number and skips blank pages without renumbering", () => {
    const pieces = pagesToPieces(splitPdfPages(raw));
    expect(pieces.map((p) => p.anchor.label)).toEqual(["p. 1", "p. 2", "p. 4", "p. 5"]);
    expect(pieces.map((p) => p.anchor.value)).toEqual(["1", "2", "4", "5"]);
  });

  it("labels merged pages as a range", () => {
    const chunks = chunkPieces(pagesToPieces(splitPdfPages(raw)));
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0]!.anchor.kind).toBe("page");
    expect(chunks[0]!.anchor.label).toMatch(/^pp\. 1-/);
  });
});

const hasPdftotext = (() => {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasPdftotext)("extractPdfPages (real pdftotext)", () => {
  it("reads a real three page PDF", async () => {
    const pages = await extractPdfPages(path.join(import.meta.dirname, "fixtures/sample.pdf"));
    expect(pages).toHaveLength(3);
    expect(pages[1]).toContain("Spacing");
    expect(pagesToPieces(pages).map((p) => p.anchor.label)).toEqual(["p. 1", "p. 2", "p. 3"]);
  });

  it("rejects a file that is not a PDF with a readable message", async () => {
    await expect(
      extractPdfPages(path.join(import.meta.dirname, "fixtures/article.html")),
    ).rejects.toThrow(/could not be read/);
  });
});

describe("htmlToMarkdown lead recovery", () => {
  const intro =
    "A closure is the combination of a function bundled together with references to its surrounding state.";
  const body = (n: number) =>
    `Paragraph ${n} of the main body explains how scope chains are resolved when a function runs, in enough words to look like real prose.`;
  const page = (extra: string) => `<html><head><title>T</title></head><body>
    <main><h1>Closures</h1>
      <section><p>${intro}</p></section>
      <aside><nav><h2>In this article</h2><ul><li>One</li></ul></nav></aside>
      <div id="content"><h2 id="a">Lexical scoping</h2>
        <p>${body(1)}</p><p>${body(2)}</p><p>${body(3)}</p><p>${body(4)}</p>${extra}
      </div></main></body></html>`;

  it("keeps a lead paragraph that sits outside the article body", () => {
    expect(htmlToMarkdown(page("")).markdown).toContain("A closure is the combination");
  });

  it("does not duplicate the lead when Readability already kept it", () => {
    const text = htmlToMarkdown(fixture("article.html")).markdown;
    expect(text.split("A closure is the combination").length - 1).toBe(1);
  });
});
