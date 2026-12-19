import Link from "next/link";
import { Button } from "@/components/ui/button";
import { TONE_BG, TONE_TEXT, percent, scoreBand, type ConceptSummary } from "@/lib/quiz";
import { cn } from "@/lib/utils";

type QuizSummaryProps = {
  exit: { href: string; label: string };
  concepts: ConceptSummary[];
  answered: number;
  total: number;
  onReview: () => void;
};

export function QuizSummary({ exit, concepts, answered, total, onReview }: QuizSummaryProps) {
  const scored = concepts.filter((c) => c.score !== null);
  const overall = scored.length
    ? scored.reduce((sum, c) => sum + (c.score ?? 0), 0) / scored.length
    : null;

  return (
    <section aria-labelledby="summary-heading" className="reveal space-y-8">
      <div>
        <h2 id="summary-heading" className="font-display text-3xl tracking-[-0.02em]">
          How it went
        </h2>
        <p className="mt-2 text-lg text-muted-foreground">
          {answered} of {total} questions answered
          {overall !== null ? (
            <>
              {", averaging "}
              <span className={TONE_TEXT[scoreBand(overall).tone]}>{percent(overall)}%</span> across
              the concepts.
            </>
          ) : (
            "."
          )}
        </p>
      </div>

      <ul className="space-y-4">
        {concepts.map((concept) => {
          const band = concept.score === null ? null : scoreBand(concept.score);
          return (
            <li key={concept.slug}>
              <div className="flex items-baseline justify-between gap-4">
                <span className="font-display text-lg">{concept.name}</span>
                <span
                  className={cn(
                    "shrink-0 font-mono text-xs tracking-wide",
                    band ? TONE_TEXT[band.tone] : "text-muted-foreground",
                  )}
                >
                  {concept.score === null
                    ? "not answered"
                    : `${band?.label} · ${percent(concept.score)}%`}
                </span>
              </div>
              <div className="mt-1.5 h-1 rounded-full bg-foreground/10" aria-hidden>
                {concept.score !== null && band ? (
                  <div
                    className={cn("h-full rounded-full", TONE_BG[band.tone])}
                    style={{ width: `${Math.max(percent(concept.score), 2)}%` }}
                  />
                ) : null}
              </div>
              <p className="mt-1 font-mono text-[0.68rem] tracking-wide text-muted-foreground">
                {concept.answered} of {concept.total}{" "}
                {concept.total === 1 ? "question" : "questions"}
              </p>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={exit.href}
          className="inline-flex h-9 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/80"
        >
          {exit.label}
        </Link>
        <Button type="button" variant="ghost" size="lg" onClick={onReview}>
          Review the questions
        </Button>
      </div>
    </section>
  );
}
