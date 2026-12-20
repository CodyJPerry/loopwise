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
    return <p className="truncate text-[0.9375rem] leading-snug font-semibold">{title}</p>;
  }
  return (
    <Link
      href={`/sources/${source.id}`}
      className="block truncate text-[0.9375rem] leading-snug font-semibold text-foreground hover:text-primary hover:underline"
    >
      {title}
    </Link>
  );
}

export function SourceList({ sources }: { sources: SourceSummary[] }) {
  if (sources.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No sources yet. Add a link, a file or some pasted text.
      </p>
    );
  }

  return (
    <ul className="divide-y divide-border">
      {sources.map((source) => {
        const host = source.url && source.title ? hostname(source.url) : null;
        return (
          <li key={source.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1">
              <SourceTitle source={source} />
              <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                {TYPE_LABEL[source.type]}
                {source.status === "ready" ? `, ${plural(source.chunkCount, "passage")}` : null}
                {host && source.url ? (
                  <>
                    {", "}
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-primary hover:text-primary-hover hover:underline"
                    >
                      {host}
                    </a>
                  </>
                ) : null}
              </p>
              {source.status === "failed" ? (
                <>
                  <p className="mt-1 text-sm text-destructive">
                    {source.error ?? "This source could not be read."}
                  </p>
                  <RetryButton topicId={source.topicId} sourceId={source.id} />
                </>
              ) : null}
              {source.status === "needs_transcript" ? (
                <TranscriptForm topicId={source.topicId} sourceId={source.id} />
              ) : null}
            </div>
            {source.status === "ready" ? null : <StatusBadge status={source.status} />}
          </li>
        );
      })}
    </ul>
  );
}
