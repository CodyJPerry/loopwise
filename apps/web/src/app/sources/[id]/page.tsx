import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HashTarget } from "@/components/reader/hash-target";
import { RichMarkdown } from "@/components/rich-markdown";
import { StatusBadge } from "@/components/sources/status-badge";
import { originalUrl } from "@/lib/original-link";
import { plural } from "@/lib/format";
import { topicCodeLang } from "@/server/highlight";
import { getSourceForReader } from "@/server/services/reader";
import { getTopic } from "@/server/services/topics";

export const dynamic = "force-dynamic";

type SourcePageProps = { params: Promise<{ id: string }> };

const TYPE_LABEL = {
  article: "Article",
  youtube: "Video transcript",
  pdf: "PDF",
  text: "Text",
  capture: "Captured page",
} as const;

export async function generateMetadata(props: SourcePageProps): Promise<Metadata> {
  const { id } = await props.params;
  const source = await getSourceForReader(id);
  return { title: source?.title ?? "Source not found" };
}

export default async function SourcePage(props: SourcePageProps) {
  const { id } = await props.params;
  const source = await getSourceForReader(id);
  if (!source) notFound();

  const lang = topicCodeLang(await getTopic(source.topicId));
  const original = originalUrl(source);
  const title = source.title ?? source.url ?? "Untitled source";

  return (
    <article className="space-y-12">
      <HashTarget />
      <nav aria-label="Breadcrumb">
        <Link
          href={`/topics/${source.topicId}`}
          className="font-mono text-xs tracking-wide text-muted-foreground uppercase hover:text-foreground"
        >
          ← {source.topicTitle}
        </Link>
      </nav>

      <header className="reveal space-y-4">
        <p className="font-mono text-xs tracking-wide text-margin uppercase">
          {TYPE_LABEL[source.type]}
          <span className="text-muted-foreground">
            {" "}
            · {plural(source.chunks.length, "passage")}
          </span>
        </p>
        <h1 className="font-display text-4xl leading-[1.08] tracking-[-0.025em] text-balance sm:text-5xl">
          {title}
        </h1>
        <div className="flex flex-wrap items-center gap-4">
          {original ? (
            <a
              href={original}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-margin underline-offset-4 hover:decoration-2"
            >
              Open original ↗
            </a>
          ) : (
            <span className="text-muted-foreground italic">
              This copy is the original. It was uploaded or pasted.
            </span>
          )}
          {source.status !== "ready" ? <StatusBadge status={source.status} /> : null}
        </div>
      </header>

      {source.chunks.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-4 py-5 text-muted-foreground italic">
          {source.status === "failed"
            ? (source.error ?? "This source could not be read.")
            : source.status === "ready"
              ? "This source produced no passages."
              : "Passages will appear here once this source has been read."}
        </p>
      ) : (
        <ol className="space-y-2">
          {source.chunks.map((chunk) => {
            const deepLink = originalUrl(source, {
              kind: chunk.anchorKind,
              value: chunk.anchorValue,
            });
            const linksSomewhereNew = deepLink !== null && deepLink !== original;
            return (
              <li
                key={chunk.position}
                id={`chunk-${chunk.position}`}
                className="passage group relative -mx-4 scroll-mt-24 rounded-md px-4 py-4"
              >
                <a
                  href={`#chunk-${chunk.position}`}
                  className="passage-mark hover:underline"
                  aria-label={`Link to passage ${chunk.anchorLabel}`}
                >
                  {chunk.anchorLabel}
                </a>
                <RichMarkdown text={chunk.text} lang={lang} />
                {linksSomewhereNew ? (
                  <a
                    href={deepLink}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 inline-block font-mono text-[0.7rem] tracking-wide text-muted-foreground uppercase opacity-70 group-hover:opacity-100 hover:text-foreground focus-visible:opacity-100"
                  >
                    Open original at {chunk.anchorLabel} ↗
                  </a>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </article>
  );
}
