import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RichTextView } from "@/components/rich-text";
import { parseBlocks, parseInline } from "@/lib/markdown";
import { plainRichText, type RichText } from "@/lib/rich-text";
import {
  highlightCode,
  resolveLang,
  richItem,
  richResult,
  toRichText,
  topicCodeLang,
} from "@/server/highlight";
import { Lru } from "@/server/highlight/lru";

const render = (value: RichText, inline = false) =>
  renderToStaticMarkup(createElement(RichTextView, { value, inline }));

describe("parseBlocks", () => {
  it("splits headings, paragraphs, lists and fenced code, keeping the fence info", () => {
    const blocks = parseBlocks(
      "### Scoping\n\nFirst line\nsame paragraph.\n\n- one\n- two\n\n```js title=a.js\nconst a = 1;\n\nlet b;\n```\nAfter.",
    );
    expect(blocks).toEqual([
      { kind: "heading", level: 3, text: "Scoping" },
      { kind: "paragraph", text: "First line same paragraph." },
      { kind: "list", ordered: false, items: ["one", "two"] },
      { kind: "code", info: "js title=a.js", text: "const a = 1;\n\nlet b;" },
      { kind: "paragraph", text: "After." },
    ]);
  });

  it("keeps an unterminated fence as code instead of dropping text", () => {
    expect(parseBlocks("```\nx")).toEqual([{ kind: "code", info: "", text: "x" }]);
  });

  it("closes a fence only with the same marker", () => {
    expect(parseBlocks("~~~py\n```\n~~~")).toEqual([{ kind: "code", info: "py", text: "```" }]);
  });

  it("parses inline code, bold and link text", () => {
    expect(parseInline("Use `let`, **not** [var](https://x).")).toEqual([
      { kind: "text", text: "Use " },
      { kind: "code", text: "let" },
      { kind: "text", text: ", " },
      { kind: "strong", text: "not" },
      { kind: "text", text: " var." },
    ]);
  });
});

describe("resolveLang", () => {
  it("maps aliases and info strings", () => {
    expect(resolveLang("js")).toBe("javascript");
    expect(resolveLang("py title=x.py")).toBe("python");
    expect(resolveLang("language-ts")).toBe("typescript");
    expect(resolveLang("bash")).toBe("shellscript");
  });
  it("falls back to plain text for unknown languages, and to the topic language when empty", () => {
    expect(resolveLang("rust")).toBe("text");
    expect(resolveLang("", "python")).toBe("python");
    expect(resolveLang("")).toBe("text");
  });
  it("reads a topic's code language structurally, defaulting to text", () => {
    expect(topicCodeLang({ id: "t" })).toBe("text");
    expect(topicCodeLang(null)).toBe("text");
    expect(topicCodeLang({ codeLanguage: "python" })).toBe("python");
  });
});

describe("toRichText", () => {
  it("highlights a fenced block with theme variables only", () => {
    const rich = toRichText("```js\nconst a = 1; // note\n```");
    const code = rich.blocks[0];
    expect(code?.kind).toBe("code");
    if (code?.kind !== "code") return;
    expect(code.lang).toBe("javascript");
    const tokens = code.lines.flat();
    expect(tokens.map((t) => t.content).join("")).toBe("const a = 1; // note");
    expect(tokens.some((t) => t.color === "var(--shiki-token-keyword)")).toBe(true);
    expect(tokens.find((t) => t.content.includes("// note"))?.italic).toBe(true);
    for (const t of tokens) if (t.color) expect(t.color).toMatch(/^var\(--shiki-[a-z0-9-]+\)$/);
  });

  it("uses the fallback language for a bare fence, and plain text for an unknown one", () => {
    const bare = toRichText("```\nx = 1\n```", { fallbackLang: "python" }).blocks[0];
    expect(bare).toMatchObject({ kind: "code", lang: "python" });
    const unknown = toRichText("```cobol\nMOVE 1 TO X\n```").blocks[0];
    expect(unknown).toEqual({ kind: "code", lang: "text", lines: [[{ content: "MOVE 1 TO X" }]] });
  });

  it("returns the cached value for the same text and language", () => {
    const text = "```ts\nlet n: number = 2;\n```";
    expect(toRichText(text)).toBe(toRichText(text));
    expect(toRichText(text, { fallbackLang: "python" })).not.toBe(toRichText(text));
  });

  it("is plain serializable data", () => {
    const rich = toRichText("Intro `x`\n\n```py\nprint('hi')\n```");
    expect(JSON.parse(JSON.stringify(rich))).toEqual(rich);
  });
});

describe("rendering never injects HTML", () => {
  it("renders <script> inside code and prose literally", () => {
    const html = render(
      toRichText(
        "Watch <script>alert(1)</script> here.\n\n```html\n<script>alert(1)</script>\n<img src=x onerror=alert(2)>\n```",
      ),
    );
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).toContain("&lt;script&gt;");
    // Highlighting splits the tag into token spans; the visible text is still the literal source.
    const text = html
      .replace(/<[^>]+>/g, "")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">");
    expect(text).toContain("<script>alert(1)</script>\n<img src=x onerror=alert(2)>");
  });

  it("drops any colour that is not a theme variable", () => {
    const evil: RichText = {
      blocks: [
        {
          kind: "code",
          lang: "javascript",
          lines: [[{ content: "x", color: "red;background:url(https://evil)" }]],
        },
      ],
    };
    const html = render(evil);
    expect(html).not.toContain("evil");
    expect(html).toContain(">x<");
  });

  it("renders a lone paragraph inline without a wrapper", () => {
    expect(render(plainRichText("Pick `const`"), true)).toBe(
      '<span>Pick </span><code class="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">const</code>',
    );
  });
});

describe("highlightCode", () => {
  it("keeps empty lines and every character", () => {
    const code = "def f():\n\n    return 1";
    const lines = highlightCode(code, "python");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toEqual([]);
    expect(lines.map((l) => l.map((t) => t.content).join("")).join("\n")).toBe(code);
  });
});

describe("richItem and richResult", () => {
  it("renders prompts, options and revealed fields", () => {
    const item = richItem({
      prompt: "What logs?\n\n```js\nlog(1)\n```",
      options: [{ index: 0, text: "`1`" }],
    });
    expect(item.prompt.blocks).toHaveLength(2);
    expect(item.options).toHaveLength(1);
    const result = richResult({
      feedback: "Close.",
      reveal: {
        answer: "It logs `1`.",
        rubric: { full: "" },
        misconceptionForChosen: { statement: "s", correction: null },
      },
    });
    expect(result.rubricFull).toBeNull();
    expect(result.misconception?.correction).toBeNull();
  });
});

describe("code reveal", () => {
  it("highlights the reference solution and the learner code as single code blocks", () => {
    const rich = richResult(
      {
        feedback: "Good.",
        response: { code: "def f():\n    return '```'", explanation: "because" },
        reveal: { answer: "a", rubric: { full: "" }, solution: "def f():\n    return 1" },
      },
      { fallbackLang: "text", codeLang: "python" },
    );
    expect(rich.solution?.blocks).toHaveLength(1);
    expect(rich.solution?.blocks[0]).toMatchObject({ kind: "code", lang: "python" });
    // A fence inside the code does not split it: the code is not parsed as markdown.
    expect(rich.code?.blocks).toHaveLength(1);
    const text = rich.code?.blocks[0]?.kind === "code" ? rich.code.blocks[0].lines : [];
    expect(text.map((l) => l.map((t) => t.content).join("")).join("\n")).toBe(
      "def f():\n    return '```'",
    );
  });
  it("adds nothing for a non-code result", () => {
    const rich = richResult({
      feedback: "x",
      response: { text: "y" },
      reveal: { answer: "a", rubric: {} },
    });
    expect(rich.solution).toBeUndefined();
    expect(rich.code).toBeUndefined();
  });
});

describe("Lru", () => {
  it("evicts the least recently used entry", () => {
    const lru = new Lru<string, number>(2);
    lru.set("a", 1);
    lru.set("b", 2);
    expect(lru.get("a")).toBe(1); // a is now most recent
    lru.set("c", 3);
    expect(lru.get("b")).toBeUndefined();
    expect(lru.get("a")).toBe(1);
    expect(lru.get("c")).toBe(3);
    expect(lru.size).toBe(2);
  });
});

describe("predict_output program", () => {
  it("highlights the program in its own language and carries nothing but the program", () => {
    const rich = richItem({
      prompt: "What does this print?",
      predict: { language: "python", program: "x = [1, 2]\nprint(len(x))" },
    });
    const block = rich.program?.blocks[0];
    expect(block?.kind).toBe("code");
    expect(block?.kind === "code" ? block.lang : null).toBe("python");
    const text = JSON.stringify(rich.program);
    expect(text).toContain("print");
    expect(Object.keys(rich).sort()).toEqual(["program", "prompt"]);
  });
});
