import { describeCall, errorSummary, formatValue, type CodeLanguage } from "@/lib/challenge";
import { cn } from "@/lib/utils";
import type { ExampleOutcome } from "@/server/services/code-challenges";
import type { LearnerCodeView } from "@/server/services/quizzes";

type ExamplesProps = {
  code: LearnerCodeView;
  /** Outcomes of the last Run, by example index. */
  outcomes: ExampleOutcome[] | null;
  /** The code changed after that Run, so the marks are out of date. */
  stale: boolean;
};

function Value({
  label,
  value,
  language,
}: {
  label: string;
  value: unknown;
  language: CodeLanguage;
}) {
  return (
    <div className="flex min-w-0 gap-3">
      <dt className="w-16 shrink-0 font-mono text-[0.66rem] tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="min-w-0 font-mono text-[0.8rem] break-words whitespace-pre-wrap">
        {formatValue(value, language)}
      </dd>
    </div>
  );
}

function Mark({ outcome }: { outcome: ExampleOutcome | undefined }) {
  if (!outcome) {
    return (
      <span className="font-mono text-[0.66rem] tracking-wide text-muted-foreground uppercase">
        Not run
      </span>
    );
  }
  return outcome.pass ? (
    <span className="font-mono text-[0.66rem] tracking-wide text-status-ready uppercase">
      <span aria-hidden>✓ </span>Passes
    </span>
  ) : (
    <span className="font-mono text-[0.66rem] tracking-wide text-status-failed uppercase">
      <span aria-hidden>✗ </span>Not Yet
    </span>
  );
}

/** The visible examples, with what the last Run produced for each. */
export function Examples({ code, outcomes, stale }: ExamplesProps) {
  const isStdout = code.mode === "stdout";
  return (
    <section aria-labelledby="examples-heading" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3
          id="examples-heading"
          className="font-mono text-xs tracking-wide text-muted-foreground uppercase"
        >
          Examples
        </h3>
        {outcomes && stale ? (
          <p className="text-xs text-muted-foreground italic">Code changed since the last run</p>
        ) : null}
      </div>
      <ol className="space-y-2.5">
        {code.examples.map((example, index) => {
          const outcome = outcomes?.find((o) => o.index === index);
          const failed = outcome && !outcome.pass;
          const error = errorSummary(outcome?.error);
          return (
            <li
              key={index}
              className={cn(
                "rounded-md border bg-card/70 px-3.5 py-3 transition-colors",
                failed && !stale
                  ? "border-status-failed/35"
                  : outcome?.pass && !stale
                    ? "border-status-ready/40"
                    : "border-border",
                stale && "opacity-80",
              )}
            >
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <p className="text-[0.95rem]">{example.name}</p>
                <Mark outcome={outcome} />
              </div>
              <dl className="space-y-1">
                <div className="flex min-w-0 gap-3">
                  <dt className="w-16 shrink-0 font-mono text-[0.66rem] tracking-wide text-muted-foreground uppercase">
                    {isStdout ? "Does" : "Calls"}
                  </dt>
                  <dd className="min-w-0 font-mono text-[0.8rem] break-words text-[var(--shiki-token-function)]">
                    {describeCall(code.entry, example, code.language, code.mode)}
                  </dd>
                </div>
                {isStdout && Array.isArray(example.expected) ? (
                  <div className="flex min-w-0 gap-3">
                    <dt className="w-16 shrink-0 font-mono text-[0.66rem] tracking-wide text-muted-foreground uppercase">
                      Prints
                    </dt>
                    <dd className="min-w-0 font-mono text-[0.8rem] break-words whitespace-pre-wrap">
                      {(example.expected as unknown[]).map(String).join("\n")}
                    </dd>
                  </div>
                ) : (
                  <Value label="Expects" value={example.expected} language={code.language} />
                )}
                {failed && outcome.got !== undefined ? (
                  <Value label="Got" value={outcome.got} language={code.language} />
                ) : null}
                {failed && error ? (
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
              {example.explain ? (
                <p className="mt-2 text-sm text-muted-foreground italic">{example.explain}</p>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
