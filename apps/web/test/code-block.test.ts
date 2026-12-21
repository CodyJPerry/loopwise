import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CodeBlock,
  codeText,
  languageName,
  plainCodeLines,
  showsLineNumbers,
  type CodeBlockProps,
} from "@/components/code/code-block";
import { RichTextView } from "@/components/rich-text";
import { LessonBody } from "@/components/lesson/lesson-body";
import { renderLessonMarkdown } from "@/components/lesson/render";
import { highlightCode, toRichText } from "@/server/highlight";

const render = (props: CodeBlockProps) => renderToStaticMarkup(createElement(CodeBlock, props));
const decode = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");
/** The text a browser gives for `pre code` (what the Copy button reads). */
const codeElementText = (html: string) => decode(html.match(/<code>([\s\S]*)<\/code>/)?.[1] ?? "");
const gutterText = (html: string) =>
  html.match(/<div aria-hidden="true" class="code-surface-gutter">([^<]*)<\/div>/)?.[1] ?? null;

const SOURCE = [
  "// sum the numbers",
  "function sum(xs) {",
  '  const label = "total: <b>";',
  "  return xs.reduce((a, b) => a + b, 0) === 10 && true;",
  "}",
  "",
  'console.log(sum([1, 2, 3, 4]), "a very long line ".repeat(8));',
].join("\n");

describe("CodeBlock", () => {
  it("numbers every line in an aria-hidden gutter outside the code element", () => {
    const html = render({ lines: highlightCode(SOURCE, "javascript"), lang: "javascript" });
    expect(gutterText(html)).toBe("1\n2\n3\n4\n5\n6\n7");
    const gutterAt = html.indexOf("code-surface-gutter");
    expect(gutterAt).toBeGreaterThan(-1);
    expect(gutterAt).toBeLessThan(html.indexOf("<pre"));
  });

  it("gives the code element exactly the raw source, so a copy has no line numbers", () => {
    const lines = highlightCode(SOURCE, "javascript");
    const html = render({ lines, lang: "javascript" });
    expect(codeText(lines)).toBe(SOURCE);
    expect(codeElementText(html)).toBe(SOURCE);
    expect(codeElementText(html)).not.toMatch(/^1/);
  });

  it("keeps Python source exact too, including blank and indented lines", () => {
    const py = "def greet(name):\n    # say hi\n\n    return f'hi {name}' if name else None";
    const html = render({ lines: highlightCode(py, "python"), lang: "python" });
    expect(codeElementText(html)).toBe(py);
    expect(html).toContain(">Python<");
  });

  it("leaves line numbers off for a single line unless asked", () => {
    const one = plainCodeLines("print(1)");
    expect(showsLineNumbers(one)).toBe(false);
    expect(gutterText(render({ lines: one, lang: "python" }))).toBeNull();
    expect(gutterText(render({ lines: one, lang: "python", showLineNumbers: true }))).toBe("1");
    const two = plainCodeLines("a\nb");
    expect(showsLineNumbers(two)).toBe(true);
    expect(plainCodeLines("0 1 2\ndone\n")).toHaveLength(2);
    expect(showsLineNumbers(plainCodeLines("done\n"))).toBe(false);
    expect(gutterText(render({ lines: two, lang: "text", showLineNumbers: false }))).toBeNull();
  });

  it("shows the language label, a Copy button, and a title in place of the label", () => {
    const lines = plainCodeLines("x");
    const html = render({ lines, lang: "typescript" });
    expect(html).toContain('<span class="code-surface-label">TypeScript</span>');
    expect(html).toMatch(/<button type="button"[^>]*class="code-surface-copy"/);
    expect(decode(html)).toContain("Copy code");
    const titled = render({ lines, lang: "text", title: "Expected output", copy: false });
    expect(titled).toContain(">Expected output<");
    expect(titled).not.toContain("<button");
  });

  it("is always on the dark code surface and scrolls long lines in a focusable pre", () => {
    const html = render({ lines: plainCodeLines("x"), lang: "text" });
    expect(html).toMatch(/^<figure data-code-block="" class="code-surface /);
    expect(html).toMatch(/<pre data-lang="text" tabindex="0" class="code-surface-pre">/);
  });

  it("drops colours that are not theme variables and renders markup literally", () => {
    const html = render({
      lines: [[{ content: "<img src=x>", color: "red;background:url(https://evil)" }]],
      lang: "html",
    });
    expect(html).not.toContain("evil");
    expect(html).not.toMatch(/<img/);
    expect(codeElementText(html)).toBe("<img src=x>");
  });

  it("names every bundled language and falls back to Text", () => {
    expect(languageName("shellscript")).toBe("Shell");
    expect(languageName("javascript")).toBe("JavaScript");
    expect(languageName("cobol")).toBe("Text");
  });
});

describe("prose surfaces use CodeBlock", () => {
  it("renders study guide and question code blocks on the code surface", () => {
    const html = renderToStaticMarkup(
      createElement(RichTextView, { value: toRichText("Run `x`:\n\n```py\nx = 1\nprint(x)\n```") }),
    );
    expect(html).toContain('class="code-surface not-prose"');
    expect(html).toContain(">Python<");
    // Inline code stays a theme-aware chip, not the dark surface.
    expect(html).toContain('<code class="rounded bg-muted');
  });

  it("renders lesson fenced code on the code surface", () => {
    const html = renderToStaticMarkup(
      createElement(LessonBody, {
        value: renderLessonMarkdown("Intro with `inline`.\n\n```js\nlet a = 1;\nlet b = 2;\n```"),
      }),
    );
    expect(html).toContain('class="code-surface not-prose"');
    expect(gutterText(html)).toBe("1\n2");
    expect(codeElementText(html)).toBe("let a = 1;\nlet b = 2;");
  });
});

describe("every code block goes through CodeBlock", () => {
  // The console is terminal output (wrapped, not numbered), so it keeps its own <pre>.
  const ALLOWED = new Set(["code/code-block.tsx", "challenge/console-panel.tsx"]);
  const root = path.resolve(import.meta.dirname, "../src/components");
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".tsx"),
  );

  it("finds the component sources", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("has no raw <pre> outside CodeBlock and the console", () => {
    const offenders = files.filter(
      (f) =>
        !ALLOWED.has(f.split(path.sep).join("/")) &&
        /<pre[\s>]/.test(readFileSync(path.join(root, f), "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("puts the editor and its console on the code surface", () => {
    const read = (f: string) => readFileSync(path.join(root, f), "utf8");
    expect(read("challenge/code-editor.tsx")).toContain('className="code-surface');
    expect(read("challenge/code-editor.tsx")).toContain("var(--code-selection)");
    expect(read("challenge/console-panel.tsx")).toContain('className="code-surface');
  });
});
