import { cn } from "@/lib/utils";
import type { MasteryRules } from "@/config";
import type { ConceptProgress } from "@/server/services/assessments";

const EPSILON = 1e-9;

function Check({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li
      className={cn("flex items-baseline gap-2", ok ? "text-foreground" : "text-muted-foreground")}
    >
      <span aria-hidden className={cn("w-3 font-mono", ok ? "text-status-ready" : "text-margin")}>
        {ok ? "✓" : "○"}
      </span>
      <span>{children}</span>
      <span className="sr-only">{ok ? "(met)" : "(not yet)"}</span>
    </li>
  );
}

/**
 * One row per concept with the three parts of the mastery rule spelled out, so the learner can
 * see exactly what stands between them and the assessment.
 */
export function ReadinessChecklist({
  concepts,
  rules,
}: {
  concepts: ConceptProgress[];
  rules: MasteryRules;
}) {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {concepts.map(({ conceptId, slug, name, evidence, evaluation }) => {
        const scoreOk = evidence.score !== null && evidence.score >= rules.scoreThreshold - EPSILON;
        return (
          <li
            key={conceptId}
            id={`ready-${slug}`}
            className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-6"
          >
            <p className="flex items-baseline gap-2">
              <span
                aria-hidden
                className={cn(
                  "font-mono text-sm",
                  evaluation.mastered ? "text-status-ready" : "text-muted-foreground",
                )}
              >
                {evaluation.mastered ? "✓" : "○"}
              </span>
              <span className="font-display text-lg leading-snug">{name}</span>
              <span className="sr-only">
                {evaluation.mastered ? ", ready" : `, not ready: ${evaluation.reasons.join("; ")}`}
              </span>
            </p>
            <ul aria-hidden className="space-y-0.5 font-mono text-[0.72rem] tracking-wide">
              <Check ok={scoreOk}>
                score{" "}
                {evidence.score === null
                  ? "none yet"
                  : `${evidence.score.toFixed(2)} of ${rules.scoreThreshold.toFixed(2)}`}
              </Check>
              {rules.requireWritten ? (
                <Check ok={evidence.writtenAttempts > 0}>
                  written answer: {evidence.writtenAttempts > 0 ? "yes" : "not yet"}
                </Check>
              ) : null}
              <Check ok={evidence.distinctDays >= rules.minDays}>
                days: {Math.min(evidence.distinctDays, rules.minDays)} of {rules.minDays}
              </Check>
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
