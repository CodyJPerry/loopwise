import { RichTextView } from "@/components/rich-text";
import { toRichText, type CodeLang } from "@/server/highlight";

/**
 * Server components only: highlights markdown on the server and renders it. Client components
 * receive pre-built RichText instead (importing this from one fails the build: server-only).
 */
export function RichMarkdown({
  text,
  lang = "text",
  inline = false,
  className,
}: {
  text: string;
  /** Fallback for fences without a language (the topic's code language). */
  lang?: CodeLang;
  inline?: boolean;
  className?: string;
}) {
  return (
    <RichTextView
      value={toRichText(text, { fallbackLang: lang })}
      inline={inline}
      className={className}
    />
  );
}
