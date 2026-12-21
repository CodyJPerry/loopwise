import { errorSummary, stoppedMessage, type ChallengeRules, type RunStatus } from "@/lib/challenge";
import { cn } from "@/lib/utils";

/** The last Run's output. Check prints nothing: hidden runs keep their output private. */
export type ConsoleState = {
  status: RunStatus;
  stdout: string;
  error?: string;
};

const MAX_LINES = 200;

/**
 * Captured output of the last Run, plus why the code stopped when it did not finish. A dark
 * terminal on the code surface, directly under the editor.
 */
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
      className="code-surface rounded-none border-t border-[var(--code-rule)] bg-[var(--code-bar)]"
    >
      <h3
        id="console-heading"
        className="flex items-center gap-2 px-4 pt-2.5 font-sans text-xs font-bold text-[var(--code-label)]"
      >
        <span aria-hidden className="size-1.5 rounded-full bg-[var(--shiki-token-keyword)]" />
        Console
      </h3>
      <div className="max-h-48 overflow-auto px-4 pt-1.5 pb-3 font-mono text-[0.78rem] leading-relaxed">
        {stopped ? <p className="text-[var(--shiki-token-parameter)]">{stopped}</p> : null}
        {error ? (
          <div className="text-[var(--shiki-token-deleted)]">
            <p>{error.head}</p>
            {error.rest ? <p className="text-[var(--code-label)]">{error.rest}</p> : null}
          </div>
        ) : null}
        {shown.length > 0 ? (
          <pre className={cn("whitespace-pre-wrap break-words", (stopped || error) && "mt-1.5")}>
            {shown.join("\n")}
            {lines.length > MAX_LINES ? `\n… ${lines.length - MAX_LINES} more lines` : null}
          </pre>
        ) : !stopped && !error ? (
          <p className="font-sans text-[var(--code-label)]">
            {state
              ? "Nothing printed."
              : `Run your code to see what ${printFn} prints. Hidden tests stay quiet.`}
          </p>
        ) : null}
      </div>
    </section>
  );
}
