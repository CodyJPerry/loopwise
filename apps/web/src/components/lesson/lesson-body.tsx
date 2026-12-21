import { CodeBlock } from "@/components/code/code-block";
import {
  inlineText,
  parseLessonInline,
  type LessonInline,
  type LessonRich,
} from "@/lib/lesson-markdown";
import { cn } from "@/lib/utils";

// Renders LessonRich. Every piece of text is a React text node, links only ever carry an
// http(s) href checked by safeHref, and code colours pass the THEME_COLOR check in CodeBlock, so
// lesson content cannot inject HTML, scripts or styles.

function Runs({ runs }: { runs: LessonInline[] }) {
  return (
    <>
      {runs.map((run, i) => {
        switch (run.kind) {
          case "text":
            return <span key={i}>{run.text}</span>;
          case "code":
            return (
              <code
                key={i}
                className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.86em] break-words"
              >
                {run.text}
              </code>
            );
          case "strong":
            return (
              <strong key={i} className="font-semibold text-foreground">
                <Runs runs={run.children} />
              </strong>
            );
          case "em":
            return (
              <em key={i}>
                <Runs runs={run.children} />
              </em>
            );
          case "link":
            return (
              <a
                key={i}
                href={run.href}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-primary underline decoration-primary/35 underline-offset-[3px] hover:decoration-primary"
              >
                <Runs runs={run.children} />
              </a>
            );
        }
      })}
    </>
  );
}

/**
 * One line of model-written text (a title, heading, objective or "clear on" point) with the
 * lesson inline grammar: code spans, strong, emphasis and safe links. Pass `links={false}` when
 * the text sits inside a link or button: links then keep only their words, so anchors never nest.
 */
export function InlineMarkdown({ text, links = true }: { text: string; links?: boolean }) {
  return <Runs runs={parseLessonInline(text, !links)} />;
}

/** Plain words of model-written inline markdown, for document titles and other text-only slots. */
export const inlinePlainText = (text: string) => inlineText(parseLessonInline(text, true));

/** A lesson section's body in reading type: 17 px, relaxed leading, code blocks full width. */
export function LessonBody({ value, className }: { value: LessonRich; className?: string }) {
  return (
    <div className={cn("space-y-4 text-[1.0625rem] leading-[1.7]", className)}>
      {value.blocks.map((block, i) => {
        switch (block.kind) {
          case "heading": {
            const Tag = block.level === 3 ? "h3" : "h4";
            return (
              <Tag
                key={i}
                className={cn(
                  "pt-2 font-bold tracking-[-0.01em] text-foreground",
                  block.level === 3 ? "text-[1.1875rem]" : "text-[1.0625rem]",
                )}
              >
                <Runs runs={block.inline} />
              </Tag>
            );
          }
          case "code":
            return <CodeBlock key={i} lang={block.lang} lines={block.lines} />;
          case "list": {
            const List = block.ordered ? "ol" : "ul";
            return (
              <List
                key={i}
                className={cn(
                  "space-y-1.5 pl-6 marker:text-ink-muted",
                  block.ordered ? "list-decimal" : "list-disc",
                )}
              >
                {block.items.map((item, j) => (
                  <li key={j} className="pl-1">
                    <Runs runs={item} />
                  </li>
                ))}
              </List>
            );
          }
          case "paragraph":
            return (
              <p key={i}>
                <Runs runs={block.inline} />
              </p>
            );
        }
      })}
    </div>
  );
}
