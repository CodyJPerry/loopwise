import { ThemeWord } from "@/components/theme-word";
import { useId } from "react";
import { Check, Clock3, RotateCcw } from "lucide-react";
import { ageLabel, heatmapCellLabel, scoreStep } from "@/lib/review";
import { percent } from "@/lib/quiz";
import { cn } from "@/lib/utils";
import type { HeatmapConcept, HeatmapModule } from "@/server/services/review";

/** Boundary ticks under the legend ramp, matching SCORE_STEPS. */
const RAMP_TICKS = ["0", "50", "70", "80", "90", "100%"];

/** A folded corner in the action amber: the "needs work" mark, a shape as well as a colour. */
function DogEar({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-0 border-t-[13px] border-l-[13px] border-t-status-action border-l-transparent",
        className,
      )}
    />
  );
}

function Legend() {
  const item = "flex items-center gap-2";
  return (
    <ul
      aria-label="Legend"
      className="flex flex-wrap items-end gap-x-6 gap-y-3 text-xs text-muted-foreground"
    >
      <li className="space-y-1 pr-4">
        <span className="block font-semibold text-foreground">Score</span>
        <span className="block">
          <span aria-hidden className="flex gap-0.5">
            {[1, 2, 3, 4, 5].map((step) => (
              <span key={step} data-step={step} className="heat-cell h-3 w-7 rounded-[3px]" />
            ))}
          </span>
          <span
            aria-hidden
            className="mt-1 flex w-[9.25rem] justify-between text-[0.6875rem] tabular-nums"
          >
            {RAMP_TICKS.map((t) => (
              <span key={t} className="w-0 text-center whitespace-nowrap">
                {t}
              </span>
            ))}
          </span>
          <span className="sr-only">
            <ThemeWord light="Darker" dark="Brighter" /> cells have higher scores, from 0 to 100%.
          </span>
        </span>
      </li>
      <li className={item}>
        <span data-step="none" className="heat-cell size-3.5 rounded-[2px] border border-border" />
        Not answered
      </li>
      <li className={item}>
        <span className="flex size-3.5 items-center justify-center rounded-[2px] ring-2 ring-foreground ring-offset-1 ring-offset-card">
          <Clock3 aria-hidden className="size-2.5" />
        </span>
        Due today
      </li>
      <li className={item}>
        <span className="relative size-3.5 rounded-[2px] bg-foreground/10">
          <DogEar className="absolute top-0 right-0 border-t-[8px] border-l-[8px]" />
        </span>
        <RotateCcw aria-hidden className="-ml-1 size-3" />
        Needs work
      </li>
      <li className={item}>
        <span className="font-semibold text-foreground tabular-nums">12d</span> days since the last
        answer
      </li>
    </ul>
  );
}

function Cell({ concept, label, href }: { concept: HeatmapConcept; label: string; href: string }) {
  const step = scoreStep(concept.score);
  const age = ageLabel(concept.daysSinceAnswer);
  const due = concept.enrolled && concept.dueToday;
  return (
    <li>
      <a
        href={href}
        aria-label={label}
        className="group block rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        <span
          data-step={step ?? "none"}
          className={cn(
            "heat-cell relative flex h-[4.5rem] flex-col justify-between overflow-hidden rounded-md px-2.5 pt-2 pb-1.5 transition-transform group-hover:-translate-y-px motion-reduce:transition-none motion-reduce:group-hover:translate-y-0",
            step === null && "border border-border",
            due && "ring-2 ring-foreground ring-offset-2 ring-offset-card",
          )}
        >
          <span
            className={cn(
              "line-clamp-2 text-[0.8125rem] leading-[1.2] font-semibold",
              concept.needsWork && "pr-3",
            )}
          >
            {concept.name}
          </span>
          <span className="flex items-end justify-between gap-1 text-[0.6875rem] leading-none font-medium tabular-nums">
            <span>{concept.score === null ? "no answers" : `${percent(concept.score)}%`}</span>
            <span className="flex items-center gap-1 opacity-90">
              {concept.needsWork ? <RotateCcw aria-hidden className="size-3" /> : null}
              {due ? <Clock3 aria-hidden className="size-3" /> : null}
              {age}
            </span>
          </span>
          {concept.needsWork ? <DogEar className="absolute top-0 right-0" /> : null}
        </span>
        {/* The readout strip at the foot of the figure; positioned against the figure, not the cell. */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 hidden truncate border-t border-border bg-card pt-2 text-xs text-foreground group-hover:block group-focus-visible:block"
        >
          {label}
        </span>
      </a>
    </li>
  );
}

type HeatmapProps = {
  modules: HeatmapModule[];
  now: Date;
  timeZone: string;
  /** Where a cell links. Defaults to the concept's anchor on the topic page it sits on. */
  conceptHref?: (concept: HeatmapConcept) => string;
};

const anchorHref = (concept: HeatmapConcept) => `#concept-${concept.slug}`;

/**
 * Every concept in the topic as one cell, grouped by module in path order. Fill is the score,
 * hatching means never answered, a ring means due today and a folded corner means needs work.
 * The list under it stays the table view.
 */
export function MasteryHeatmap({ modules, now, timeZone, conceptHref = anchorHref }: HeatmapProps) {
  // Unique per figure, so several topics can share one page (the Progress page).
  const id = useId();
  const shown = modules.filter((m) => m.concepts.length > 0);
  if (shown.length === 0) return null;
  return (
    <figure aria-labelledby={`${id}-title`} className="group/heat relative space-y-6 pb-10">
      <figcaption className="space-y-3">
        <p id={`${id}-title`} className="sr-only">
          Mastery by concept, grouped by module
        </p>
        <Legend />
      </figcaption>
      {shown.map((m) => (
        <section key={m.moduleId} aria-labelledby={`${id}-${m.moduleId}`} className="space-y-2">
          <h3
            id={`${id}-${m.moduleId}`}
            className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
          >
            <span className="text-xs font-semibold text-primary">Module {m.position}</span>
            <span className="text-[0.9375rem] font-bold tracking-[-0.01em]">{m.title}</span>
            {m.mastered ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[0.6875rem] font-semibold text-primary-foreground">
                <Check aria-hidden className="size-3" />
                Mastered
              </span>
            ) : null}
          </h3>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-1.5">
            {m.concepts.map((c) => (
              <Cell
                key={c.conceptId}
                concept={c}
                label={heatmapCellLabel(c, now, timeZone)}
                href={conceptHref(c)}
              />
            ))}
          </ul>
        </section>
      ))}
      <p
        aria-hidden
        className="absolute inset-x-0 bottom-0 border-t border-border pt-2 text-xs text-muted-foreground group-has-[a:focus-visible]/heat:invisible group-has-[a:hover]/heat:invisible"
      >
        Point at a concept for its score, last answer and next review.
      </p>
    </figure>
  );
}
