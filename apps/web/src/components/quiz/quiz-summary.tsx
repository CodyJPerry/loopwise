import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { BAND_BG, BAND_TEXT } from "@/components/quiz/focus";
import { percent, scoreBand, type ConceptSummary } from "@/lib/quiz";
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
    <section
      aria-labelledby="summary-heading"
      className="reveal space-y-6 rounded-xl border border-border bg-card p-5 sm:p-6"
    >
      <div>
        <h2
          id="summary-heading"
          className="text-[1.875rem] leading-tight font-extrabold tracking-[-0.03em]"
        >
          How it went
        </h2>
        <p className="mt-1.5 text-base text-muted-foreground">
          {answered} of {total} questions answered
          {overall !== null ? (
            <>
              {", averaging "}
              <span className={cn("font-bold", BAND_TEXT[scoreBand(overall).tone])}>
                {percent(overall)}%
              </span>{" "}
              across the concepts.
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
                <span className="text-[0.9375rem] font-semibold">{concept.name}</span>
                <span
                  className={cn(
                    "shrink-0 text-[0.8125rem] font-semibold",
                    band ? BAND_TEXT[band.tone] : "text-muted-foreground",
                  )}
                >
                  {concept.score === null
                    ? "not answered"
                    : `${band?.label}, ${percent(concept.score)}%`}
                </span>
              </div>
              <div className="mt-2 h-2 rounded-full bg-muted" aria-hidden>
                {concept.score !== null && band ? (
                  <div
                    className={cn("h-full rounded-full", BAND_BG[band.tone])}
                    style={{ width: `${Math.max(percent(concept.score), 2)}%` }}
                  />
                ) : null}
              </div>
              <p className="mt-1 text-[0.8125rem] text-muted-foreground">
                {concept.answered} of {concept.total}{" "}
                {concept.total === 1 ? "question" : "questions"}
              </p>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-3">
        <Link href={exit.href} className={buttonVariants({ size: "lg" })}>
          {exit.label}
        </Link>
        <Button type="button" variant="ghost" size="lg" onClick={onReview}>
          Review the questions
        </Button>
      </div>
    </section>
  );
}
