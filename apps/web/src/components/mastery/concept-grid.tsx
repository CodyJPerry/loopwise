import { heatmapCellLabel, scoreStep } from "@/lib/review";
import { cn } from "@/lib/utils";
import type { HeatmapModule } from "@/server/services/review";

type ConceptGridProps = { modules: HeatmapModule[]; now: Date; timeZone: string };

/**
 * The topic page's compact mastery view: one small tile per concept in path order, shaded by
 * score with the same `.heat-cell` ramp as the full heatmap on /progress. Each tile links to the
 * concept on the map; its name, score and review state are in the accessible label.
 */
export function ConceptGrid({ modules, now, timeZone }: ConceptGridProps) {
  const concepts = modules.flatMap((m) => m.concepts);
  if (concepts.length === 0) return null;
  return (
    <div className="space-y-3.5">
      <ul aria-label="Concepts by score" className="grid grid-cols-8 gap-1.5">
        {concepts.map((c) => {
          const step = scoreStep(c.score);
          const label = heatmapCellLabel(c, now, timeZone);
          return (
            <li key={c.conceptId}>
              <a
                href={`#concept-${c.slug}`}
                aria-label={label}
                title={label}
                data-step={step ?? "none"}
                className={cn(
                  "heat-cell relative block aspect-square rounded-[6px] transition-transform hover:-translate-y-px motion-reduce:transition-none",
                  step === null && "border border-border",
                  c.needsWork && "ring-2 ring-status-action ring-offset-1 ring-offset-card",
                )}
              />
            </li>
          );
        })}
      </ul>
      <ul
        aria-label="Legend"
        className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground"
      >
        <li className="flex items-center gap-1.5">
          <span
            data-step="none"
            className="heat-cell size-2.5 rounded-[3px] border border-border"
          />
          Not started
        </li>
        <li className="flex items-center gap-1.5">
          <span data-step="2" className="heat-cell size-2.5 rounded-[3px]" />
          Growing
        </li>
        <li className="flex items-center gap-1.5">
          <span data-step="5" className="heat-cell size-2.5 rounded-[3px]" />
          Strong
        </li>
        {concepts.some((c) => c.needsWork) ? (
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] ring-2 ring-status-action ring-offset-1 ring-offset-card" />
            Needs work
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/** Concepts whose module has been passed. */
export function masteredConceptCount(modules: HeatmapModule[]): number {
  return modules.filter((m) => m.mastered).reduce((n, m) => n + m.concepts.length, 0);
}
