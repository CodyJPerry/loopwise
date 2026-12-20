import { Meter } from "@/components/coach/meter";
import { percent, scoreBand, type ScoreBand } from "@/lib/quiz";
import { formatDate, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ConceptMasteryView } from "@/server/services/mastery";

/** Band words in Coach tones: Not Yet is a stage, so amber, never red. */
const BAND_TEXT: Record<ScoreBand["tone"], string> = {
  ready: "text-status-ready",
  busy: "text-foreground",
  action: "text-status-action",
  failed: "text-status-busy",
};

const nameLink = "font-semibold hover:text-primary hover:underline";

/** Weakest first (the service's order), then the never-practised concepts in a muted line. */
export function MasteryList({
  mastery,
  threshold,
}: {
  mastery: ConceptMasteryView[];
  /** MASTERY_SCORE_THRESHOLD, drawn as a tick on each meter. */
  threshold: number;
}) {
  const practised = mastery.filter((m) => m.score !== null);
  const untouched = mastery.filter((m) => m.score === null);

  return (
    <div className="space-y-6">
      {practised.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing practised yet. Answer a few questions and each concept gets a score here, weakest
          first.
        </p>
      ) : (
        <ol className="space-y-4">
          {practised.map((m) => {
            const score = m.score ?? 0;
            const band = scoreBand(score);
            return (
              <li key={m.conceptId} className="space-y-2">
                <div className="flex items-baseline justify-between gap-4 text-[0.9375rem]">
                  <a href={`#concept-${m.slug}`} className={nameLink}>
                    {m.name}
                  </a>
                  <span className="shrink-0 font-bold tabular-nums">{score.toFixed(2)}</span>
                </div>
                <Meter
                  value={score}
                  threshold={threshold}
                  label={`${m.name} mastery`}
                  valueText={`${percent(score)}%, ${band.label}, needs ${percent(threshold)}%`}
                />
                <p className="text-[0.8125rem] text-muted-foreground">
                  <span className={cn("font-semibold", BAND_TEXT[band.tone])}>{band.label}</span>
                  {", "}
                  {plural(m.attempts, "attempt")}
                  {m.lastReviewedAt ? `, last reviewed ${formatDate(m.lastReviewedAt)}` : null}
                </p>
              </li>
            );
          })}
        </ol>
      )}

      {untouched.length > 0 ? (
        <div className="text-muted-foreground">
          <p className="text-[0.8125rem] font-bold text-foreground">
            Not practised yet ({untouched.length})
          </p>
          <p className="mt-1.5 text-sm leading-relaxed">
            {untouched.map((m, i) => (
              <span key={m.conceptId}>
                {i > 0 ? ", " : null}
                <a href={`#concept-${m.slug}`} className="hover:text-foreground hover:underline">
                  {m.name}
                </a>
              </span>
            ))}
          </p>
        </div>
      ) : null}
    </div>
  );
}
