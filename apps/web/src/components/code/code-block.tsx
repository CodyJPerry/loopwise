import { Fragment, type ReactNode } from "react";
import { THEME_COLOR, type CodeToken } from "@/lib/rich-text";
import { cn } from "@/lib/utils";
import { CopyButton } from "./copy-button";

// The one code block of the app: always dark (the `.code-surface` scope in globals.css sets its
// own --shiki-* values), a header bar with the language and a Copy button, and a line-number
// gutter outside the <code> element, so neither copying nor selection picks the numbers up.
// Server-renderable and safe inside client components; every piece of code is a text node and
// the only style applied is a colour that matched THEME_COLOR.

const LANG_NAME: Record<string, string> = {
  javascript: "JavaScript",
  typescript: "TypeScript",
  jsx: "JSX",
  tsx: "TSX",
  python: "Python",
  json: "JSON",
  shellscript: "Shell",
  html: "HTML",
  css: "CSS",
  sql: "SQL",
  text: "Text",
};

/** "python" -> "Python"; anything unknown shows as plain text. */
export const languageName = (lang: string) => LANG_NAME[lang] ?? "Text";

/** The raw code of highlighted lines: exactly what the Copy button puts on the clipboard. */
export const codeText = (lines: CodeToken[][]) =>
  lines.map((line) => line.map((token) => token.content).join("")).join("\n");

/** Unhighlighted lines for program output and other plain text. */
// Program output usually ends in a newline; drop that one so it adds no empty numbered line.
export const plainCodeLines = (text: string): CodeToken[][] =>
  text
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => (line ? [{ content: line }] : []));

/** Line numbers default on for two or more lines and off for a one-liner. */
export const showsLineNumbers = (lines: CodeToken[][], requested?: boolean) =>
  requested ?? lines.length > 1;

function Token({ token }: { token: CodeToken }) {
  const color = token.color && THEME_COLOR.test(token.color) ? token.color : undefined;
  if (!color && !token.italic) return <>{token.content}</>;
  return (
    <span style={{ color, fontStyle: token.italic ? "italic" : undefined }}>{token.content}</span>
  );
}

export type CodeBlockProps = {
  lines: CodeToken[][];
  lang: string;
  /** Replaces the language label in the header bar (for example "Expected output"). */
  title?: ReactNode;
  showLineNumbers?: boolean;
  copy?: boolean;
  className?: string;
};

export function CodeBlock({
  lines,
  lang,
  title,
  showLineNumbers,
  copy = true,
  className,
}: CodeBlockProps) {
  const numbered = showsLineNumbers(lines, showLineNumbers);
  return (
    <figure data-code-block="" className={cn("code-surface not-prose", className)}>
      <figcaption className="code-surface-bar">
        <span className="code-surface-label">{title ?? languageName(lang)}</span>
        {copy ? <CopyButton /> : null}
      </figcaption>
      <div className="code-surface-body">
        {numbered ? (
          <div aria-hidden className="code-surface-gutter">
            {lines.map((_, i) => i + 1).join("\n")}
          </div>
        ) : null}
        {/* Focusable so keyboard users can scroll long lines sideways. */}
        <pre data-lang={lang} tabIndex={0} className="code-surface-pre">
          <code>
            {lines.map((line, i) => (
              // Real newlines between lines, so a manual selection keeps its line breaks.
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
    </figure>
  );
}
