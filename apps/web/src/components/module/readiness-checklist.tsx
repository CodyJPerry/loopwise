import { Check, Circle } from "lucide-react";
import { Meter } from "@/components/coach/meter";
import { cn } from "@/lib/utils";
import { atLeast } from "@/server/progress/rules";
import type { MasteryRules } from "@/config";
import type { ConceptProgress } from "@/server/services/assessments";

function Requirement({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  const Icon = ok ? Check : Circle;
  return (
    <li
      className={cn("flex items-center gap-1.5", ok ? "text-foreground" : "text-muted-foreground")}
    >
      <Icon
        aria-hidden
        strokeWidth={ok ? 2.75 : 2}
        className={cn("size-3.5 shrink-0", ok ? "text-primary" : "text-locked")}
      />
      <span>{children}</span>
      <span className="sr-only">{ok ? "(met)" : "(not yet)"}</span>
    </li>
  );
}

/**
 * One meter per concept with a tick at the mastery threshold, and the three parts of the mastery
 * rule underneath, so the learner sees exactly what stands between them and the assessment.
 */
export function ReadinessChecklist({
  concepts,
  rules,
}: {
  concepts: ConceptProgress[];
  rules: MasteryRules;
}) {
  const threshold = rules.scoreThreshold.toFixed(2);
  return (
    <ul className="space-y-5">
      {concepts.map(({ conceptId, slug, name, evidence, evaluation }) => {
        const score = evidence.score;
        const scoreOk = score !== null && atLeast(score, rules.scoreThreshold);
        return (
          <li key={conceptId} id={`ready-${slug}`} className="scroll-mt-24 space-y-2">
            <p className="flex items-baseline justify-between gap-4 text-[0.9375rem]">
              <span className="font-semibold">
                {name}
                <span className="sr-only">
                  {evaluation.mastered
                    ? ", ready"
                    : `, not ready: ${evaluation.reasons.join("; ")}`}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 font-bold tabular-nums">
                {evaluation.mastered ? (
                  <Check aria-hidden className="size-4 text-primary" strokeWidth={2.75} />
                ) : null}
                {score === null ? "No score" : score.toFixed(2)}
              </span>
            </p>
            <Meter
              value={score ?? 0}
              threshold={rules.scoreThreshold}
              label={`${name} score`}
              valueText={
                score === null
                  ? `No score yet, needs ${threshold}`
                  : `${score.toFixed(2)}, needs ${threshold}`
              }
            />
            <ul
              aria-label={`${name} requirements`}
              className="flex flex-wrap gap-x-3.5 gap-y-1 text-[0.8125rem]"
            >
              <Requirement ok={scoreOk}>Score {threshold}</Requirement>
              {rules.requireWritten ? (
                <Requirement ok={evidence.writtenAttempts > 0}>Written answer</Requirement>
              ) : null}
              <Requirement ok={evidence.distinctDays >= rules.minDays}>
                {Math.min(evidence.distinctDays, rules.minDays)} of {rules.minDays} days
              </Requirement>
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
