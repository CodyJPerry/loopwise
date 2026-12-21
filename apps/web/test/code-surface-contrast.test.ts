import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The always-dark code surface: every token colour, the gutter and the header label must reach
// WCAG AA (4.5:1) on the panel they sit on. Values are read from globals.css itself, so the test
// fails if anyone edits the palette below the bar.

const AA = 4.5;
const css = readFileSync(path.resolve(import.meta.dirname, "../src/app/globals.css"), "utf8");
const block = css.match(/\n\s*\.code-surface \{([^}]*)\}/)?.[1] ?? "";
const vars = new Map(
  [...block.matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [m[1]!, m[2]!]),
);

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const get = (name: string) => {
  const value = vars.get(name);
  if (!value) throw new Error(`${name} is not a hex colour in the .code-surface block`);
  return value;
};

describe("code surface contrast", () => {
  it("finds the palette in globals.css", () => {
    expect(vars.size).toBeGreaterThan(15);
  });

  const tokens = [...vars.keys()].filter(
    (k) => k.startsWith("--shiki-token-") || k === "--shiki-foreground",
  );

  it.each(tokens)("%s reaches 4.5:1 on the panel", (name) => {
    expect(contrast(get(name), get("--code-panel"))).toBeGreaterThanOrEqual(AA);
  });

  it("covers every token the highlighter can emit", () => {
    for (const name of ["keyword", "string", "constant", "function", "parameter", "comment"]) {
      expect(tokens).toContain(`--shiki-token-${name}`);
    }
  });

  it("keeps the gutter numbers readable on the panel and the label on the header bar", () => {
    expect(contrast(get("--code-gutter"), get("--code-panel"))).toBeGreaterThanOrEqual(AA);
    expect(contrast(get("--code-label"), get("--code-bar"))).toBeGreaterThanOrEqual(AA);
    expect(contrast(get("--code-label"), get("--code-panel"))).toBeGreaterThanOrEqual(AA);
  });

  it("keeps selected text readable", () => {
    expect(contrast("#ffffff", get("--code-selection"))).toBeGreaterThanOrEqual(AA);
  });

  it("keeps the editor readable on its active line and under a selection", () => {
    // CodeMirror keeps token colours inside a selection, so tokens get the 3:1 large-UI floor
    // there (a transient state) while plain text keeps 4.5:1.
    for (const bg of ["--code-active-line", "--code-selection"]) {
      expect(contrast(get("--shiki-foreground"), get(bg))).toBeGreaterThanOrEqual(AA);
      for (const name of tokens) expect(contrast(get(name), get(bg))).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(get("--code-cursor"), get("--code-panel"))).toBeGreaterThanOrEqual(AA);
  });

  it("keeps console text readable on the header bar colour", () => {
    for (const name of [
      "--shiki-foreground",
      "--code-label",
      "--shiki-token-deleted",
      "--shiki-token-parameter",
    ]) {
      expect(contrast(get(name), get("--code-bar"))).toBeGreaterThanOrEqual(AA);
    }
  });
});
