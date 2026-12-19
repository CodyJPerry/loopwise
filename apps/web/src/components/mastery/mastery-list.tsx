import { TONE_BG, TONE_TEXT, percent, scoreBand } from "@/lib/quiz";
import { formatDate, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ConceptMasteryView } from "@/server/services/mastery";

/** Weakest first (the service's order), then the never-practised concepts in a muted line. */
export function MasteryList({ mastery }: { mastery: ConceptMasteryView[] }) {
  const practised = mastery.filter((m) => m.score !== null);
  const untouched = mastery.filter((m) => m.score === null);

  return (
    <div className="space-y-8">
      {practised.length === 0 ? (
        <p className="text-muted-foreground italic">
          Nothing practised yet. Answer a few questions and each concept gets a score here, weakest
          first.
        </p>
      ) : (
        <ol className="space-y-4">
          {practised.map((m) => {
            const score = m.score ?? 0;
            const band = scoreBand(score);
            return (
              <li key={m.conceptId}>
                <div className="flex items-baseline justify-between gap-4">
                  <a
                    href={`#concept-${m.slug}`}
                    className="font-display text-lg decoration-margin/70 decoration-1 underline-offset-4 hover:underline"
                  >
                    {m.name}
                  </a>
                  <span
                    className={cn("shrink-0 font-mono text-xs tracking-wide", TONE_TEXT[band.tone])}
                  >
                    {percent(score)}%
                  </span>
                </div>
                <div
                  role="meter"
                  aria-label={`${m.name} mastery`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent(score)}
                  aria-valuetext={`${percent(score)}%, ${band.label}`}
                  className="mt-1.5 h-1 rounded-full bg-foreground/10"
                >
                  <div
                    className={cn("h-full rounded-full", TONE_BG[band.tone])}
                    style={{ width: `${Math.max(percent(score), 2)}%` }}
                  />
                </div>
                <p className="mt-1 font-mono text-[0.68rem] tracking-wide text-muted-foreground">
                  {band.label} · {plural(m.attempts, "attempt")}
                  {m.lastReviewedAt ? ` · last reviewed ${formatDate(m.lastReviewedAt)}` : null}
                </p>
              </li>
            );
          })}
        </ol>
      )}

      {untouched.length > 0 ? (
        <div className="text-muted-foreground">
          <p className="font-mono text-[0.7rem] tracking-wide uppercase">
            Not practised yet · {untouched.length}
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
