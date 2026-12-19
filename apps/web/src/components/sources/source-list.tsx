import Link from "next/link";
import { RetryButton, TranscriptForm } from "@/components/sources/source-actions";
import { StatusBadge } from "@/components/sources/status-badge";
import { plural } from "@/lib/format";
import type { SourceSummary } from "@/server/services/sources";

const TYPE_LABEL: Record<SourceSummary["type"], string> = {
  article: "Article",
  youtube: "Video",
  pdf: "PDF",
  text: "Text",
  capture: "Capture",
};

function hostname(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function displayTitle(source: SourceSummary): string {
  return source.title ?? source.url ?? "Untitled source";
}

function SourceTitle({ source }: { source: SourceSummary }) {
  const title = displayTitle(source);
  if (source.status !== "ready") {
    return <p className="truncate font-display text-lg leading-snug">{title}</p>;
  }
  return (
    <Link
      href={`/sources/${source.id}`}
      className="block truncate font-display text-lg leading-snug decoration-margin/70 decoration-1 underline-offset-4 hover:underline"
    >
      {title}
    </Link>
  );
}

export function SourceList({ sources }: { sources: SourceSummary[] }) {
  if (sources.length === 0) {
    return (
      <p className="text-muted-foreground italic">
        No sources yet. Add a link, a file or some pasted text above.
      </p>
    );
  }

  return (
    <ul className="divide-y divide-border border-y border-border">
      {sources.map((source) => {
        const host = source.url && source.title ? hostname(source.url) : null;
        return (
          <li
            key={source.id}
            className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4"
          >
            <div className="min-w-0 flex-1">
              <SourceTitle source={source} />
              <p className="font-mono text-[0.7rem] tracking-wide text-muted-foreground">
                {TYPE_LABEL[source.type]}
                {source.status === "ready" ? ` · ${plural(source.chunkCount, "passage")}` : null}
                {host && source.url ? (
                  <>
                    {" · "}
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-border underline-offset-2 hover:decoration-foreground"
                    >
                      {host}
                    </a>
                  </>
                ) : null}
              </p>
              {source.status === "failed" ? (
                <>
                  <p className="mt-1 text-sm text-destructive italic">
                    {source.error ?? "This source could not be read."}
                  </p>
                  <RetryButton topicId={source.topicId} sourceId={source.id} />
                </>
              ) : null}
              {source.status === "needs_transcript" ? (
                <TranscriptForm topicId={source.topicId} sourceId={source.id} />
              ) : null}
            </div>
            <StatusBadge status={source.status} />
          </li>
        );
      })}
    </ul>
  );
}
