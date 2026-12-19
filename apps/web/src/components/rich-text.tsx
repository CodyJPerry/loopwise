import { Fragment } from "react";
import { cn } from "@/lib/utils";
import { THEME_COLOR, type CodeToken, type Inline, type RichText } from "@/lib/rich-text";

// Pure renderer for RichText, usable from server and client components. Every piece of text is
// a React text node; the only style ever applied is a colour that matched THEME_COLOR, so
// stored content can never inject HTML or arbitrary CSS.

const LANG_LABEL: Record<string, string> = {
  javascript: "js",
  typescript: "ts",
  jsx: "jsx",
  tsx: "tsx",
  python: "py",
  json: "json",
  shellscript: "sh",
  html: "html",
  css: "css",
  sql: "sql",
};

function InlineRuns({ runs }: { runs: Inline[] }) {
  return (
    <>
      {runs.map((run, i) => {
        if (run.kind === "code") {
          return (
            <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
              {run.text}
            </code>
          );
        }
        if (run.kind === "strong") {
          return (
            <strong key={i} className="font-semibold">
              {run.text}
            </strong>
          );
        }
        return <span key={i}>{run.text}</span>;
      })}
    </>
  );
}

function Token({ token }: { token: CodeToken }) {
  const color = token.color && THEME_COLOR.test(token.color) ? token.color : undefined;
  if (!color && !token.italic) return <>{token.content}</>;
  return (
    <span style={{ color, fontStyle: token.italic ? "italic" : undefined }}>{token.content}</span>
  );
}

export function CodeBlock({ lang, lines }: { lang: string; lines: CodeToken[][] }) {
  const label = LANG_LABEL[lang];
  return (
    <div className="code-block group/code relative">
      {label ? (
        <span
          aria-hidden
          className="absolute top-2 right-3 font-mono text-[0.62rem] tracking-[0.14em] text-muted-foreground/70 uppercase select-none"
        >
          {label}
        </span>
      ) : null}
      <pre
        data-lang={lang}
        className="overflow-x-auto rounded-md border border-border bg-[var(--shiki-background)] px-4 py-3 font-mono text-[0.82rem] leading-relaxed text-[var(--shiki-foreground)]"
      >
        <code>
          {lines.map((line, i) => (
            // Real newlines between lines, so copying code from the page keeps its line breaks.
            <Fragment key={i}>
              {i > 0 ? "\n" : null}
              <span className="line">
                {line.map((token, j) => (
                  <Token key={j} token={token} />
                ))}
              </span>
            </Fragment>
          ))}
        </code>
      </pre>
    </div>
  );
}

type RichTextViewProps = {
  value: RichText;
  /**
   * Inline contexts (options, one-line feedback): a lone paragraph renders without a wrapper.
   * Anything with code blocks or several paragraphs still renders as blocks.
   */
  inline?: boolean;
  className?: string;
};

export function RichTextView({ value, inline = false, className }: RichTextViewProps) {
  const { blocks } = value;
  const only = blocks.length === 1 ? blocks[0] : undefined;
  if (inline && only?.kind === "paragraph") return <InlineRuns runs={only.inline} />;
  if (inline && blocks.length === 0) return null;

  return (
    <div className={cn("space-y-4", className)}>
      {blocks.map((block, i) => {
        switch (block.kind) {
          case "heading":
            return (
              <p
                key={i}
                role="heading"
                aria-level={Math.min(block.level + 1, 6)}
                className="font-display text-xl tracking-[-0.01em]"
              >
                <InlineRuns runs={block.inline} />
              </p>
            );
          case "code":
            return <CodeBlock key={i} lang={block.lang} lines={block.lines} />;
          case "list": {
            const List = block.ordered ? "ol" : "ul";
            return (
              <List
                key={i}
                className={cn(
                  "space-y-1 pl-6 marker:text-muted-foreground",
                  block.ordered ? "list-decimal" : "list-disc",
                )}
              >
                {block.items.map((item, j) => (
                  <li key={j}>
                    <InlineRuns runs={item} />
                  </li>
                ))}
              </List>
            );
          }
          case "paragraph":
            return (
              <p key={i}>
                <InlineRuns runs={block.inline} />
              </p>
            );
        }
      })}
    </div>
  );
}
