import { passageName } from "@/lib/anchor-label";
import type { Metadata } from "next";
import { ExternalLink } from "lucide-react";
import { notFound } from "next/navigation";
import { Breadcrumbs, LEARN_CRUMB } from "@/components/breadcrumbs";
import { Placeholder } from "@/components/page-section";
import { HashTarget } from "@/components/reader/hash-target";
import { RichMarkdown } from "@/components/rich-markdown";
import { StatusBadge } from "@/components/sources/status-badge";
import { buttonVariants } from "@/components/ui/button";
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
    <article className="mx-auto max-w-3xl space-y-8">
      <HashTarget />
      <header className="reveal space-y-3">
        <Breadcrumbs
          items={[
            LEARN_CRUMB,
            { label: source.topicTitle, href: `/topics/${source.topicId}` },
            { label: "Source" },
          ]}
        />
        <h1 className="text-[2.25rem] leading-[1.05] font-extrabold tracking-[-0.035em] text-balance sm:text-5xl">
          {title}
        </h1>
        <p className="text-base text-muted-foreground">
          {TYPE_LABEL[source.type]}, {plural(source.chunks.length, "passage")}.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {original ? (
            <a
              href={original}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "outline" })}
            >
              Open original
              <ExternalLink aria-hidden />
            </a>
          ) : (
            <span className="text-sm text-muted-foreground">
              This copy is the original. It was uploaded or pasted.
            </span>
          )}
          {source.status !== "ready" ? <StatusBadge status={source.status} /> : null}
        </div>
      </header>

      {source.chunks.length === 0 ? (
        <Placeholder>
          {source.status === "failed"
            ? (source.error ?? "This source could not be read.")
            : source.status === "ready"
              ? "This source produced no passages."
              : "Passages will appear here once this source has been read."}
        </Placeholder>
      ) : (
        <ol className="space-y-3">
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
                className="passage group scroll-mt-24 rounded-xl border border-border bg-card px-5 py-4 sm:px-6"
              >
                <a
                  href={`#chunk-${chunk.position}`}
                  className="passage-mark hover:underline"
                  aria-label={`Link to passage ${passageName(chunk.anchorLabel, chunk.position)}`}
                >
                  {passageName(chunk.anchorLabel, chunk.position)}
                </a>
                <RichMarkdown text={chunk.text} lang={lang} className="passage-text" />
                {linksSomewhereNew ? (
                  <a
                    href={deepLink}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 inline-block max-w-full text-[0.8125rem] font-semibold break-all text-muted-foreground hover:text-primary focus-visible:text-primary"
                  >
                    Open original at {passageName(chunk.anchorLabel, chunk.position)}
                    <ExternalLink aria-hidden className="ml-1 inline size-3.5 -translate-y-px" />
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
