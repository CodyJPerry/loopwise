import { errorSummary, stoppedMessage, type ChallengeRules, type RunStatus } from "@/lib/challenge";
import { cn } from "@/lib/utils";

/** The last Run's output. Check prints nothing: hidden runs keep their output private. */
export type ConsoleState = {
  status: RunStatus;
  stdout: string;
  error?: string;
};

const MAX_LINES = 200;

/** Captured output of the last Run, plus why the code stopped when it did not finish. */
export function ConsolePanel({
  state,
  rules,
  language,
}: {
  state: ConsoleState | null;
  rules: ChallengeRules;
  language: "javascript" | "typescript" | "python";
}) {
  const stopped = state ? stoppedMessage(state.status, rules) : null;
  const error = state?.status === "error" ? errorSummary(state.error) : null;
  const lines = state?.stdout ? state.stdout.replace(/\n$/, "").split("\n") : [];
  const shown = lines.slice(0, MAX_LINES);
  const printFn = language === "python" ? "print()" : "console.log()";

  return (
    <section
      aria-labelledby="console-heading"
      className="border-t border-border bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))]"
    >
      <h3
        id="console-heading"
        className="flex items-center gap-2 px-4 pt-2.5 font-mono text-[0.66rem] tracking-wide text-muted-foreground uppercase"
      >
        <span aria-hidden className="size-1.5 rounded-full bg-margin/70" />
        Console
      </h3>
      <div className="max-h-48 overflow-auto px-4 pt-1.5 pb-3 font-mono text-[0.78rem] leading-relaxed">
        {stopped ? <p className="text-status-action">{stopped}</p> : null}
        {error ? (
          <div className="text-status-failed">
            <p>{error.head}</p>
            {error.rest ? <p className="text-status-failed/75">{error.rest}</p> : null}
          </div>
        ) : null}
        {shown.length > 0 ? (
          <pre className={cn("whitespace-pre-wrap break-words", (stopped || error) && "mt-1.5")}>
            {shown.join("\n")}
            {lines.length > MAX_LINES ? `\n… ${lines.length - MAX_LINES} more lines` : null}
          </pre>
        ) : !stopped && !error ? (
          <p className="text-muted-foreground italic">
            {state
              ? "Nothing printed."
              : `Run your code to see what ${printFn} prints. Hidden tests stay quiet.`}
          </p>
        ) : null}
      </div>
    </section>
  );
}
