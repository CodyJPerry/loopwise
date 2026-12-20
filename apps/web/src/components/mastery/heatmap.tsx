import { Check, Clock3, RotateCcw } from "lucide-react";
import { ageLabel, heatmapCellLabel, scoreStep } from "@/lib/review";
import { percent } from "@/lib/quiz";
import { cn } from "@/lib/utils";
import type { HeatmapConcept, HeatmapModule } from "@/server/services/review";

/** Boundary ticks under the legend ramp, matching SCORE_STEPS. */
const RAMP_TICKS = ["0", "50", "70", "80", "90", "100%"];

/** A folded corner in the margin red: the "needs work" mark, a shape as well as a colour. */
function DogEar({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-0 border-t-[13px] border-l-[13px] border-t-margin border-l-transparent",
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
      className="flex flex-wrap items-end gap-x-6 gap-y-3 font-mono text-[0.66rem] tracking-wide text-muted-foreground"
    >
      <li className="space-y-1 pr-4">
        <span className="block uppercase">Score</span>
        <span className="block">
          <span aria-hidden className="flex gap-0.5">
            {[1, 2, 3, 4, 5].map((step) => (
              <span key={step} data-step={step} className="heat-cell h-3 w-7 rounded-[2px]" />
            ))}
          </span>
          <span aria-hidden className="mt-0.5 flex w-[9.25rem] justify-between">
            {RAMP_TICKS.map((t) => (
              <span key={t} className="w-0 text-center whitespace-nowrap">
                {t}
              </span>
            ))}
          </span>
          <span className="sr-only">Darker cells have higher scores, from 0 to 100%.</span>
        </span>
      </li>
      <li className={item}>
        <span data-step="none" className="heat-cell size-3.5 rounded-[2px] border border-border" />
        Not answered
      </li>
      <li className={item}>
        <span className="flex size-3.5 items-center justify-center rounded-[2px] ring-2 ring-foreground ring-offset-1 ring-offset-paper">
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
        <span className="text-foreground">12d</span> days since the last answer
      </li>
    </ul>
  );
}

function Cell({ concept, label }: { concept: HeatmapConcept; label: string }) {
  const step = scoreStep(concept.score);
  const age = ageLabel(concept.daysSinceAnswer);
  const due = concept.enrolled && concept.dueToday;
  return (
    <li>
      <a
        href={`#concept-${concept.slug}`}
        aria-label={label}
        className="group block rounded-[4px] outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        <span
          data-step={step ?? "none"}
          className={cn(
            "heat-cell relative flex h-[4.5rem] flex-col justify-between overflow-hidden rounded-[3px] px-2 pt-1.5 pb-1 transition-transform group-hover:-translate-y-px",
            step === null && "border border-border",
            due && "ring-2 ring-foreground ring-offset-2 ring-offset-paper",
          )}
        >
          <span
            className={cn("line-clamp-2 text-[0.8rem] leading-[1.15]", concept.needsWork && "pr-3")}
          >
            {concept.name}
          </span>
          <span className="flex items-end justify-between gap-1 font-mono text-[0.66rem] leading-none tabular-nums">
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
          className="pointer-events-none absolute inset-x-0 bottom-0 hidden truncate border-t border-border bg-background pt-2 font-mono text-[0.72rem] text-foreground group-hover:block group-focus-visible:block"
        >
          {label}
        </span>
      </a>
    </li>
  );
}

type HeatmapProps = { modules: HeatmapModule[]; now: Date; timeZone: string };

/**
 * Every concept in the topic as one cell, grouped by module in path order. Fill is the score,
 * hatching means never answered, a ring means due today and a folded corner means needs work.
 * The list under it stays the table view.
 */
export function MasteryHeatmap({ modules, now, timeZone }: HeatmapProps) {
  const shown = modules.filter((m) => m.concepts.length > 0);
  if (shown.length === 0) return null;
  return (
    <figure aria-labelledby="heatmap-title" className="group/heat relative space-y-6 pb-10">
      <figcaption className="space-y-3">
        <p id="heatmap-title" className="sr-only">
          Mastery by concept, grouped by module
        </p>
        <Legend />
      </figcaption>
      {shown.map((m) => (
        <section key={m.moduleId} aria-labelledby={`heat-${m.moduleId}`} className="space-y-2">
          <h3
            id={`heat-${m.moduleId}`}
            className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm"
          >
            <span className="font-mono text-[0.68rem] tracking-wide text-margin uppercase">
              Module {m.position}
            </span>
            <span className="font-display">{m.title}</span>
            {m.mastered ? (
              <span className="inline-flex items-center gap-1 font-mono text-[0.62rem] tracking-wide text-status-ready uppercase">
                <Check aria-hidden className="size-3" />
                Mastered
              </span>
            ) : null}
          </h3>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-1.5">
            {m.concepts.map((c) => (
              <Cell key={c.conceptId} concept={c} label={heatmapCellLabel(c, now, timeZone)} />
            ))}
          </ul>
        </section>
      ))}
      <p
        aria-hidden
        className="absolute inset-x-0 bottom-0 border-t border-border pt-2 font-mono text-[0.72rem] text-muted-foreground italic group-has-[a:focus-visible]/heat:invisible group-has-[a:hover]/heat:invisible"
      >
        Point at a concept for its score, last answer and next review.
      </p>
    </figure>
  );
}
