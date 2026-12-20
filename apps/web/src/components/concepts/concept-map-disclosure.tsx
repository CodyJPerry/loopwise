import { ConceptMap } from "@/components/concepts/concept-map";
import type { SourceLegend } from "@/components/concepts/citation-chip";
import type { CodeLang } from "@/server/highlight";
import type { ConceptMapView } from "@/server/services/generation";

const PREVIEW = 6;

/**
 * The full map is reference material, so it starts folded to a one-line summary. A native
 * <details> gives disclosure semantics and keyboard support for free; HashTarget opens it when
 * a #concept- link points inside.
 */
export function ConceptMapDisclosure({
  map,
  legend,
  dimmed,
  lang,
}: {
  map: ConceptMapView;
  legend: SourceLegend;
  dimmed: boolean;
  lang?: CodeLang;
}) {
  const names = map.concepts.map((c) => c.name);
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:border-primary/50 motion-reduce:transition-none [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-bold">
          {map.concepts.length} concepts{" "}
          <span className="font-semibold text-primary group-open:hidden">Show all</span>
          <span className="hidden font-semibold text-primary group-open:inline">Hide</span>
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground group-open:invisible">
          {names.slice(0, PREVIEW).join(", ")}
          {names.length > PREVIEW ? ", ..." : ""}
        </span>
      </summary>
      <div className={dimmed ? "mt-6 opacity-50 transition-opacity" : "mt-6"}>
        <ConceptMap map={map} legend={legend} lang={lang} />
      </div>
    </details>
  );
}
