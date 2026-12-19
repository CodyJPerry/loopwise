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
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md border border-border px-4 py-3 transition-colors hover:bg-card/70 [&::-webkit-details-marker]:hidden">
        <span className="font-mono text-xs tracking-wide">
          {map.concepts.length} concepts ·{" "}
          <span className="text-margin underline decoration-margin/50 underline-offset-4 group-open:hidden">
            show all
          </span>
          <span className="hidden text-margin underline decoration-margin/50 underline-offset-4 group-open:inline">
            hide
          </span>
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground italic group-open:invisible">
          {names.slice(0, PREVIEW).join(", ")}
          {names.length > PREVIEW ? ", ..." : ""}
        </span>
      </summary>
      <div className={dimmed ? "mt-8 opacity-50 transition-opacity" : "mt-8"}>
        <ConceptMap map={map} legend={legend} lang={lang} />
      </div>
    </details>
  );
}
