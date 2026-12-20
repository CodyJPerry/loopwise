import {
  errorSummary,
  formatValue,
  stoppedMessage,
  type ChallengeRules,
  type CodeLanguage,
} from "@/lib/challenge";
import { StatusPill } from "@/components/coach/status-pill";
import { cn } from "@/lib/utils";
import type { HiddenSummary } from "@/server/services/code-challenges";

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type HiddenTestsProps = {
  summary: HiddenSummary;
  language: CodeLanguage;
  rules: ChallengeRules;
  stale: boolean;
};

/** Check results: pass or Not Yet per hidden test, with details for the first failure only. */
export function HiddenTests({ summary, language, rules, stale }: HiddenTestsProps) {
  const allPass = summary.passed === summary.total && !summary.couldNotFinish;
  const stopped = summary.couldNotFinish ? stoppedMessage(summary.status, rules) : null;
  const failure = summary.firstFailure;
  const error = errorSummary(
    failure?.error ?? (summary.couldNotFinish ? summary.error : undefined),
  );

  return (
    <section aria-labelledby="hidden-heading" className={cn("space-y-3", stale && "opacity-80")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="hidden-heading" className="text-[0.8125rem] font-bold text-foreground">
          Hidden tests
        </h3>
        <StatusPill
          status={allPass ? "mastered" : "not-yet"}
          label={`${summary.passed} of ${summary.total} pass`}
        />
      </div>

      <ol className="flex flex-wrap gap-1.5" aria-label="Each hidden test">
        {summary.outcomes.map((outcome) => (
          <li key={outcome.label} title={capitalize(outcome.label)}>
            <span className="sr-only">
              {capitalize(outcome.label)}: {outcome.pass ? "passes" : "Not Yet"}
            </span>
            <span aria-hidden>
              <StatusPill
                status={outcome.pass ? "mastered" : "not-yet"}
                label={outcome.label.replace(/^hidden test (\d+) of \d+$/, "$1")}
              />
            </span>
          </li>
        ))}
      </ol>

      {stopped ? (
        <p className="rounded-[0.875rem] border border-status-busy/30 bg-status-busy/5 px-3.5 py-2.5 text-sm">
          {stopped} Every hidden test counts as Not Yet until the code finishes.
        </p>
      ) : null}

      {failure ? (
        <div className="rounded-[0.875rem] border border-border bg-background px-3.5 py-3">
          <p className="mb-2 text-[0.9375rem] font-semibold">
            {capitalize(failure.label)} <span className="text-muted-foreground">is Not Yet</span>
          </p>
          <dl className="space-y-1">
            {failure.expected !== undefined ? (
              <div className="flex min-w-0 gap-3">
                <dt className="w-16 shrink-0 text-xs font-semibold text-muted-foreground">
                  Expects
                </dt>
                <dd className="min-w-0 font-mono text-[0.8rem] break-words whitespace-pre-wrap">
                  {formatValue(failure.expected, language)}
                </dd>
              </div>
            ) : null}
            {failure.got !== undefined ? (
              <div className="flex min-w-0 gap-3">
                <dt className="w-16 shrink-0 text-xs font-semibold text-muted-foreground">Got</dt>
                <dd className="min-w-0 font-mono text-[0.8rem] break-words whitespace-pre-wrap">
                  {formatValue(failure.got, language)}
                </dd>
              </div>
            ) : null}
            {error ? (
              <div className="flex min-w-0 gap-3">
                <dt className="w-16 shrink-0 text-xs font-semibold text-status-failed">Error</dt>
                <dd className="min-w-0 font-mono text-[0.8rem] break-words text-status-failed">
                  {error.head}
                </dd>
              </div>
            ) : null}
          </dl>
          <p className="mt-2 text-sm text-muted-foreground">
            Only the first test that is Not Yet shows its values. Fix it, then check again.
          </p>
        </div>
      ) : allPass ? (
        <p className="text-sm text-muted-foreground">
          Every hidden test passes. Explain why it works, then submit.
        </p>
      ) : null}
    </section>
  );
}
