import Link from "next/link";
import type { Citation } from "@/server/services/generation";

export type SourceLegend = Map<string, { title: string; mark: string | null }>;

/** A reference to a passage, e.g. "S2 t=12:40", opening the in-app reader there. */
export function CitationChip({ citation, legend }: { citation: Citation; legend: SourceLegend }) {
  const source = legend.get(citation.sourceId);
  const mark = source?.mark;
  return (
    <Link
      href={`/sources/${citation.sourceId}#chunk-${citation.position}`}
      title={source ? `${source.title}, ${citation.label}` : citation.label}
      className="inline-flex max-w-[14rem] items-center gap-1 truncate rounded-full bg-teal-soft px-2.5 py-1 text-xs font-semibold text-teal-ink transition-colors hover:bg-[color-mix(in_oklch,var(--teal-soft),var(--primary)_14%)] motion-reduce:transition-none"
    >
      {mark ? <span className="text-primary">{mark}</span> : null}
      <span className="truncate">{citation.label}</span>
    </Link>
  );
}

/**
 * Short source marks (S1, S2...) are only worth showing when citations span several sources;
 * with one source every chip would carry the same prefix.
 */
export function buildLegend(
  sources: { id: string; title: string | null; url: string | null }[],
  citedSourceIds: Set<string>,
): SourceLegend {
  const showMarks = citedSourceIds.size > 1;
  return new Map(
    sources.map((s, index) => [
      s.id,
      { title: s.title ?? s.url ?? "Untitled source", mark: showMarks ? `S${index + 1}` : null },
    ]),
  );
}
