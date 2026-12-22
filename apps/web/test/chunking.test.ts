import { describe, expect, it } from "vitest";
import { chunkPieces, MAX_CHUNK_TOKENS, type Piece } from "@/server/chunking/chunk";
import { markdownToPieces, textToPieces } from "@/server/chunking/markdown";
import { estimateTokens } from "@/server/chunking/tokens";

const para = (words: number, word = "alpha") => Array(words).fill(word).join(" ");

const heading = (value: string): Piece["anchor"] => ({
  kind: "heading",
  label: `#${value}`,
  value,
});

describe("chunkPieces", () => {
  it("estimates tokens as ceil(chars / 4)", () => {
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
  });

  it("merges small neighbours up to the target and keeps the first anchor", () => {
    const pieces: Piece[] = ["one", "two", "three"].map((value) => ({
      anchor: heading(value),
      text: `## ${value}\n\nShort body for ${value}.`,
    }));
    const chunks = chunkPieces(pieces);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.anchor.value).toBe("one");
    expect(chunks[0]!.text).toContain("## three");
  });

  it("does not merge past the ~500 token target", () => {
    const pieces: Piece[] = ["a", "b", "c"].map((value) => ({
      anchor: heading(value),
      text: para(150, `${value}xxxxxx`), // about 260 tokens each
    }));
    const chunks = chunkPieces(pieces);
    expect(chunks.map((c) => c.anchor.value)).toEqual(["a", "b", "c"]);
    expect(chunks.map((c) => c.position)).toEqual([0, 1, 2]);
  });

  it("splits a piece above the maximum at paragraph boundaries and keeps its anchor", () => {
    const paragraphs = Array.from({ length: 6 }, (_, i) => para(1000, `w${i}`)); // ~1250 tokens each
    const chunks = chunkPieces([{ anchor: heading("big"), text: paragraphs.join("\n\n") }]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(MAX_CHUNK_TOKENS);
      expect(c.anchor.value).toBe("big");
    }
    // Paragraph boundaries are respected: no chunk contains half of a paragraph.
    for (const c of chunks) {
      for (const part of c.text.split("\n\n")) expect(part.split(" ")).toHaveLength(1000);
    }
  });

  it("splits one huge paragraph at sentence boundaries", () => {
    const sentence = `${para(60)}. `;
    const text = sentence.repeat(120); // one paragraph, ~1900 tokens
    const chunks = chunkPieces([{ anchor: heading("s"), text }]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(MAX_CHUNK_TOKENS);
      expect(c.text.endsWith(".")).toBe(true);
    }
  });

  it("hard-splits text with no boundaries at all", () => {
    const chunks = chunkPieces([{ anchor: heading("x"), text: "x".repeat(20_000) }]);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.tokenCount <= MAX_CHUNK_TOKENS)).toBe(true);
  });

  it("labels merged page pieces as a range", () => {
    const pieces: Piece[] = [3, 4].map((n) => ({
      anchor: { kind: "page", label: `p. ${n}`, value: String(n) },
      text: `Page ${n} text.`,
    }));
    const [chunk] = chunkPieces(pieces);
    expect(chunk!.anchor).toEqual({ kind: "page", label: "pp. 3-4", value: "3" });
  });

  it("drops empty pieces and disables merging with mergeTarget 0", () => {
    const pieces: Piece[] = ["a", "b"].map((v) => ({ anchor: heading(v), text: `text ${v}` }));
    pieces.push({ anchor: heading("empty"), text: "   " });
    expect(chunkPieces(pieces, { mergeTarget: 0 })).toHaveLength(2);
  });
});

describe("markdownToPieces", () => {
  const md = [
    "Intro paragraph before any heading.",
    "",
    "# Setup",
    "",
    "Install the tool.",
    "",
    "```sh",
    "npm install",
    "",
    "npm run build",
    "```",
    "",
    "## Usage",
    "",
    "Run it.",
    "",
    "## Usage",
    "",
    "Run it again.",
  ].join("\n");

  it("anchors text before the first heading by paragraph and then by heading", () => {
    const pieces = markdownToPieces(md);
    expect(pieces[0]!.anchor).toEqual({ kind: "paragraph", label: "¶ 1", value: "1" });
    expect(pieces[1]!.anchor).toEqual({ kind: "heading", label: "Setup", value: "setup" });
  });

  it("keeps a code fence with its blank lines in one block", () => {
    const setup = markdownToPieces(md)[1]!;
    expect(setup.text).toContain("npm install\n\nnpm run build");
  });

  it("de-duplicates repeated heading slugs", () => {
    const values = markdownToPieces(md).map((p) => p.anchor.value);
    expect(values).toEqual(["1", "setup", "usage", "usage-2"]);
  });

  it("prefers real element ids from the page", () => {
    const headingIds = new Map([["setup", ["install-guide"]]]);
    const pieces = markdownToPieces(md, { headingIds });
    expect(pieces[1]!.anchor.value).toBe("install-guide");
  });

  it("names a passage by its heading text, never by the id used for the deep link", () => {
    const headingIds = new Map([["setup", ["tab-1"]]]);
    const [, setup] = markdownToPieces(md, { headingIds });
    expect(setup!.anchor).toEqual({ kind: "heading", label: "Setup", value: "tab-1" });
  });

  it("falls back to the passage number for a heading that is only an id-like token", () => {
    const pieces = markdownToPieces(
      "# tab-1\n\nBody one.\n\n## section_2\n\nBody two.\n\n## Real name\n\nBody three.",
    );
    expect(pieces.map((p) => p.anchor.label)).toEqual(["¶ 1", "¶ 2", "Real name"]);
  });

  it("cleans markdown from the label and shortens a very long heading", () => {
    const [piece] = markdownToPieces(
      `## The \`let\` and **const** keywords ${"x".repeat(120)}\n\nBody.`,
    );
    expect(piece!.anchor.label.startsWith("The let and const keywords")).toBe(true);
    expect(piece!.anchor.label.length).toBeLessThanOrEqual(80);
    expect(piece!.anchor.label.endsWith("…")).toBe(true);
  });

  it("never splits a section's heading from its text when the section is small", () => {
    const chunks = chunkPieces(markdownToPieces("# A\n\nBody of A.\n\n# B\n\nBody of B."), {
      mergeTarget: 0,
    });
    expect(chunks[0]!.text).toBe("# A\n\nBody of A.");
    expect(chunks[1]!.text).toBe("# B\n\nBody of B.");
  });
});

describe("textToPieces", () => {
  it("numbers paragraphs split on blank lines", () => {
    const pieces = textToPieces("first\n\nsecond\n\nthird");
    expect(pieces.map((p) => p.anchor.label)).toEqual(["¶ 1", "¶ 2", "¶ 3"]);
  });

  it("falls back to one paragraph per line when there are no blank lines", () => {
    expect(textToPieces("a\nb\nc")).toHaveLength(3);
  });
});
