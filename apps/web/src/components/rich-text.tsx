import { CodeBlock } from "@/components/code/code-block";
import type { Inline, RichText } from "@/lib/rich-text";
import { cn } from "@/lib/utils";

// Pure renderer for RichText, usable from server and client components. Every piece of text is
// a React text node; code blocks go through CodeBlock, which applies only colours that match
// THEME_COLOR, so stored content can never inject HTML or arbitrary CSS.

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
                className="text-lg font-bold tracking-[-0.01em]"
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
