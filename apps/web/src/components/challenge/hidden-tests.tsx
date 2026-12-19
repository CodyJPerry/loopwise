import {
  errorSummary,
  formatValue,
  stoppedMessage,
  type ChallengeRules,
  type CodeLanguage,
} from "@/lib/challenge";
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
        <h3
          id="hidden-heading"
          className="font-mono text-xs tracking-wide text-muted-foreground uppercase"
        >
          Hidden tests
        </h3>
        <p
          className={cn(
            "font-display text-lg italic",
            allPass ? "text-status-ready" : "text-status-failed",
          )}
        >
          {summary.passed} of {summary.total} pass
        </p>
      </div>

      <ol className="flex flex-wrap gap-1.5" aria-label="Each hidden test">
        {summary.outcomes.map((outcome) => (
          <li
            key={outcome.label}
            title={capitalize(outcome.label)}
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[0.68rem]",
              outcome.pass
                ? "border-status-ready/40 bg-status-ready/8 text-status-ready"
                : "border-status-failed/35 bg-status-failed/6 text-status-failed",
            )}
          >
            <span aria-hidden>{outcome.pass ? "✓" : "✗"}</span>
            <span className="sr-only">
              {capitalize(outcome.label)}: {outcome.pass ? "passes" : "Not Yet"}
            </span>
            <span aria-hidden>{outcome.label.replace(/^hidden test (\d+) of \d+$/, "$1")}</span>
          </li>
        ))}
      </ol>

      {stopped ? (
        <p className="rounded-md border border-status-action/40 bg-status-action/6 px-3.5 py-2.5 text-sm">
          {stopped} Every hidden test counts as Not Yet until the code finishes.
        </p>
      ) : null}

      {failure ? (
        <div className="rounded-md border border-status-failed/30 bg-card/70 px-3.5 py-3">
          <p className="mb-2 text-[0.95rem]">
            {capitalize(failure.label)} <span className="text-muted-foreground">is Not Yet</span>
          </p>
          <dl className="space-y-1">
            {failure.expected !== undefined ? (
              <div className="flex min-w-0 gap-3">
                <dt className="w-16 shrink-0 font-mono text-[0.66rem] tracking-wide text-muted-foreground uppercase">
                  Expects
                </dt>
                <dd className="min-w-0 font-mono text-[0.8rem] break-words whitespace-pre-wrap">
                  {formatValue(failure.expected, language)}
                </dd>
              </div>
            ) : null}
            {failure.got !== undefined ? (
              <div className="flex min-w-0 gap-3">
                <dt className="w-16 shrink-0 font-mono text-[0.66rem] tracking-wide text-muted-foreground uppercase">
                  Got
                </dt>
                <dd className="min-w-0 font-mono text-[0.8rem] break-words whitespace-pre-wrap">
                  {formatValue(failure.got, language)}
                </dd>
              </div>
            ) : null}
            {error ? (
              <div className="flex min-w-0 gap-3">
                <dt className="w-16 shrink-0 font-mono text-[0.66rem] tracking-wide text-status-failed uppercase">
                  Error
                </dt>
                <dd className="min-w-0 font-mono text-[0.8rem] break-words text-status-failed">
                  {error.head}
                </dd>
              </div>
            ) : null}
          </dl>
          <p className="mt-2 text-sm text-muted-foreground italic">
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
