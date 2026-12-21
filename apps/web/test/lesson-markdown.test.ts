import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LessonBody } from "@/components/lesson/lesson-body";
import { renderLessonMarkdown } from "@/components/lesson/render";
import { inlineText, parseLessonInline, safeHref } from "@/lib/lesson-markdown";
import { isFocusRoute } from "@/lib/focus-route";

const html = (markdown: string, lang?: Parameters<typeof renderLessonMarkdown>[1]) =>
  renderToStaticMarkup(createElement(LessonBody, { value: renderLessonMarkdown(markdown, lang) }));

describe("lesson markdown: sanitizing", () => {
  it("shows raw HTML as text, never as elements", () => {
    const out = html(
      '<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n- <b onclick="x()">bold</b>',
    );
    // No real elements or attributes: tags and quotes only ever appear escaped.
    expect(out).not.toMatch(/<(script|img|b)[\s>]|onerror="|onclick="/);
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(out).toContain("&lt;img src=x onerror=");
  });

  it("only links http and https, with noopener", () => {
    const out = html(
      "See [MDN](https://developer.mozilla.org/en-US/docs/Web) or [home](http://x.org).",
    );
    expect(out).toContain(
      '<a href="https://developer.mozilla.org/en-US/docs/Web" target="_blank" rel="noopener noreferrer"',
    );
    expect(out).toContain('href="http://x.org/"');
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html;base64,PHNjcmlwdD4=",
      "vbscript:msgbox",
      "//evil.example",
      "/relative",
      "java\tscript:alert(1)",
      "file:///etc/passwd",
    ]) {
      const md = `[click](${bad})`;
      const rendered = html(md);
      expect(rendered, bad).not.toContain("<a ");
      expect(rendered, bad).not.toMatch(/href=/);
      // Plain text either way: "click" alone, or the whole "[click](...)" when the URL has
      // characters the link grammar does not accept.
      expect(rendered.replace(/<[^>]+>/g, ""), bad).toContain("click");
    }
    expect(safeHref("https://a.example/path?q=1#x")).toBe("https://a.example/path?q=1#x");
    expect(safeHref("mailto:a@b.c")).toBeNull();
  });

  it("keeps the text of a refused link and does not nest links", () => {
    expect(inlineText(parseLessonInline("[*bad* link](javascript:x) after"))).toBe(
      "bad link after",
    );
    const nested = parseLessonInline("[a [b](https://b.example)](https://a.example)");
    expect(JSON.stringify(nested)).not.toMatch(/"link".*"link"/);
  });

  it("never applies a style that is not a theme colour", () => {
    const out = html("```js\nconst a = 1; // note\n```");
    for (const [, style] of out.matchAll(/style="([^"]*)"/g)) {
      expect(style).toMatch(
        /^(color:var\(--shiki-[a-z0-9-]+\)(;font-style:italic)?|font-style:italic)$/,
      );
    }
  });
});

describe("lesson markdown: structure", () => {
  it("demotes headings below the section's h2", () => {
    const out = html("# Big\n\n## Medium\n\n### Small\n\n#### Tiny");
    expect(out).toMatch(/<h3[^>]*><span>Big<\/span><\/h3>/);
    expect(out).toMatch(/<h3[^>]*><span>Medium<\/span><\/h3>/);
    expect(out).toMatch(/<h4[^>]*><span>Small<\/span><\/h4>/);
    expect(out).toMatch(/<h4[^>]*><span>Tiny<\/span><\/h4>/);
    expect(out).not.toMatch(/<h[12]/);
  });

  it("renders lists, emphasis and inline code", () => {
    const out = html(
      "Use **let** or *const*, not _var_.\n\n1. First `x`\n2. Second\n\n- one\n- **two**",
    );
    expect(out).toContain("<strong");
    expect(out).toContain("<em><span>const</span></em>");
    expect(out).toContain("<em><span>var</span></em>");
    expect(out).toMatch(/<ol[^>]*list-decimal[^>]*>.*<code[^>]*>x<\/code>/);
    expect(out).toMatch(/<ul[^>]*list-disc/);
  });

  it("leaves snake_case and lone asterisks alone", () => {
    expect(inlineText(parseLessonInline("call my_long_name and 2 * 3 * 4"))).toBe(
      "call my_long_name and 2 * 3 * 4",
    );
    expect(parseLessonInline("my_long_name").every((r) => r.kind === "text")).toBe(true);
  });

  it("keeps markdown inside code spans literal", () => {
    const runs = parseLessonInline("`**not bold** [x](https://a.b)` and ``a ` b``");
    expect(runs[0]).toEqual({ kind: "code", text: "**not bold** [x](https://a.b)" });
    expect(runs.at(-1)).toEqual({ kind: "code", text: "a ` b" });
  });
});

describe("lesson markdown: code", () => {
  it("highlights fenced code in its language, with the topic language as fallback", () => {
    const rich = renderLessonMarkdown(
      "```js\nconst x = 1;\n```\n\n```\nlet y = 2;\n```",
      "javascript",
    );
    const [a, b] = rich.blocks;
    expect(a).toMatchObject({ kind: "code", lang: "javascript" });
    expect(b).toMatchObject({ kind: "code", lang: "javascript" });
    const colours = a?.kind === "code" ? a.lines.flat().filter((t) => t.color) : [];
    expect(colours.length).toBeGreaterThan(0);
  });

  it("keeps code text exact, including HTML inside a fence", () => {
    const out = html('```html\n<div class="a">&amp;</div>\n```');
    expect(out).not.toContain('<div class="a">');
    const text = out.replace(/<[^>]+>/g, "");
    expect(text).toContain("&lt;div class=&quot;a&quot;&gt;&amp;amp;&lt;/div&gt;");
  });

  it("unknown languages fall back to plain text", () => {
    const rich = renderLessonMarkdown("```cobol\nDISPLAY 'HI'.\n```");
    expect(rich.blocks[0]).toMatchObject({ kind: "code", lang: "text" });
  });
});

describe("lesson page route", () => {
  it("is a reading page, not a focus route: the header stays", () => {
    expect(isFocusRoute("/topics/t/modules/m/lessons/2", new URLSearchParams())).toBe(false);
  });
});
