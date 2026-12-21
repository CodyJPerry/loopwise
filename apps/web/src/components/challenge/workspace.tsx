"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ConsolePanel, type ConsoleState } from "@/components/challenge/console-panel";
import { Examples } from "@/components/challenge/examples";
import { HiddenTests } from "@/components/challenge/hidden-tests";
import {
  LANGUAGE_LABEL,
  clearDraft,
  countWords,
  readDraft,
  stoppedMessage,
  writeDraft,
  type ChallengeDraft,
  type ChallengeRules,
} from "@/lib/challenge";
import { ANSWER_MAX } from "@/lib/quiz";
import { cn } from "@/lib/utils";
import { checkCodeAction, runExamplesAction } from "@/server/actions/code-challenges";
import type { ExampleOutcome, HiddenSummary } from "@/server/services/code-challenges";
import type { LearnerCodeView } from "@/server/services/quizzes";

// CodeMirror is a separate chunk, fetched only when a challenge renders.
const CodeEditor = dynamic(() => import("@/components/challenge/code-editor"), {
  ssr: false,
  loading: () => <EditorPlaceholder />,
});

function EditorPlaceholder() {
  return (
    <div
      className="code-surface flex h-full items-start gap-3 rounded-none px-4 py-4"
      role="status"
      aria-label="Loading the editor"
    >
      <div aria-hidden className="w-6 space-y-2.5 border-r border-[var(--code-rule)] pt-1 pr-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="h-2 rounded-full bg-[var(--code-rule)]" />
        ))}
      </div>
      <div aria-hidden className="flex-1 space-y-2.5 pt-1">
        {[62, 80, 45, 70, 30].map((w) => (
          <div
            key={w}
            className="h-2 rounded-full bg-[var(--code-active-line)]"
            style={{ width: `${w}%` }}
          />
        ))}
      </div>
    </div>
  );
}

const noSubscribe = () => () => {};
function useIsMac(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => /Mac|iPhone|iPad/.test(navigator.platform),
    () => false,
  );
}

const DRAFT_SAVE_MS = 400;

export type ChallengeResponse = { code: string; explanation: string };

type ChallengeWorkspaceProps = {
  activityId: string;
  code: LearnerCodeView;
  /** The prompt, rendered by the caller (server-highlighted RichText). */
  prompt: React.ReactNode;
  /** Practice allows Check; an assessment runs the visible examples only. */
  context: "practice" | "assessment";
  rules: ChallengeRules;
  onSubmit: (response: ChallengeResponse) => void;
  pending: boolean;
  error: string | null;
  labels?: { submit: string; pending: string };
};

type Busy = "run" | "check" | null;

const isClient = () => true;
const isServer = () => false;

/**
 * Restores this question's draft from localStorage. The server render (and hydration) use the
 * starter; once hydrated, the body remounts with the draft as its initial state.
 */
export function ChallengeWorkspace(props: ChallengeWorkspaceProps) {
  const hydrated = useSyncExternalStore(noSubscribe, isClient, isServer);
  const { activityId, code } = props;
  const draft = useMemo(() => {
    if (!hydrated) return null;
    const stored = readDraft(activityId);
    return stored && (stored.code !== code.starter || stored.explanation) ? stored : null;
  }, [hydrated, activityId, code.starter]);
  return <WorkspaceBody key={hydrated ? "client" : "server"} {...props} draft={draft} />;
}

function WorkspaceBody({
  activityId,
  code: challenge,
  prompt,
  context,
  rules,
  onSubmit,
  pending,
  error,
  labels,
  draft,
}: ChallengeWorkspaceProps & { draft: ChallengeDraft | null }) {
  const id = useId();
  const isMac = useIsMac();
  const mod = isMac ? "⌘" : "Ctrl";
  const canCheck = context === "practice";

  const [code, setCode] = useState(draft?.code ?? challenge.starter);
  const [explanation, setExplanation] = useState(draft?.explanation ?? "");
  const [restored, setRestored] = useState(draft !== null);
  const [busy, setBusy] = useState<Busy>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [run, setRun] = useState<{ code: string; examples: ExampleOutcome[] } | null>(null);
  const [consoleState, setConsoleState] = useState<ConsoleState | null>(null);
  const [check, setCheck] = useState<{ code: string; summary: HiddenSummary } | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const keepRef = useRef<HTMLButtonElement>(null);
  const edited = useRef(false);

  // Save the draft shortly after each edit; an untouched starter needs no draft.
  useEffect(() => {
    if (!edited.current) return;
    const timer = setTimeout(() => {
      if (code === challenge.starter && explanation.trim() === "") clearDraft(activityId);
      else writeDraft(activityId, { code, explanation, savedAt: Date.now() });
    }, DRAFT_SAVE_MS);
    return () => clearTimeout(timer);
  }, [activityId, challenge.starter, code, explanation]);

  const editCode = useCallback((next: string) => {
    edited.current = true;
    setCode(next);
  }, []);
  const editExplanation = (next: string) => {
    edited.current = true;
    setExplanation(next);
  };

  useEffect(() => {
    if (confirmingReset) keepRef.current?.focus();
  }, [confirmingReset]);

  const doRun = useCallback(async () => {
    if (busy || pending || code.trim() === "") return;
    setBusy("run");
    setActionError(null);
    setAnnouncement("Running the examples.");
    try {
      const outcome = await runExamplesAction(activityId, code);
      if (outcome.status === "error") {
        setActionError(outcome.message);
        setAnnouncement(outcome.message);
        return;
      }
      const { result } = outcome;
      setRun({ code, examples: result.examples });
      setConsoleState({ status: result.status, stdout: result.stdout, error: result.error });
      const passed = result.examples.filter((e) => e.pass).length;
      const stopped = stoppedMessage(result.status, rules);
      setAnnouncement(
        stopped ??
          `${passed} of ${result.examples.length} ${result.examples.length === 1 ? "example passes" : "examples pass"}.`,
      );
    } catch {
      setActionError("The code runner did not answer. Try again in a moment.");
    } finally {
      setBusy(null);
    }
  }, [activityId, busy, code, pending, rules]);

  const doCheck = useCallback(async () => {
    if (!canCheck || busy || pending || code.trim() === "") return;
    setBusy("check");
    setActionError(null);
    setAnnouncement("Checking the hidden tests.");
    try {
      const outcome = await checkCodeAction(activityId, code);
      if (outcome.status === "error") {
        setActionError(outcome.message);
        setAnnouncement(outcome.message);
        return;
      }
      const summary = outcome.result;
      setCheck({ code, summary });
      const stopped = summary.couldNotFinish ? stoppedMessage(summary.status, rules) : null;
      setAnnouncement(
        stopped ??
          `${summary.passed} of ${summary.total} hidden tests pass.${summary.firstFailure ? ` First Not Yet: ${summary.firstFailure.label}.` : ""}`,
      );
    } catch {
      setActionError("The code runner did not answer. Try again in a moment.");
    } finally {
      setBusy(null);
    }
  }, [activityId, busy, canCheck, code, pending, rules]);

  function reset() {
    editCode(challenge.starter);
    setRun(null);
    setCheck(null);
    setConsoleState(null);
    setConfirmingReset(false);
    setRestored(false);
    setAnnouncement("Code reset to the starter.");
  }

  const words = countWords(explanation);
  const enoughWords = words >= rules.minWords;
  const tooLong = explanation.length > ANSWER_MAX;
  const canSubmit = !pending && !busy && code.trim() !== "" && enoughWords && !tooLong;

  function submit() {
    if (!canSubmit) return;
    onSubmit({ code, explanation: explanation.trim() });
  }

  // Shortcuts anywhere in the workspace. The editor handles its own (and marks them handled).
  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
      return;
    event.preventDefault();
    if (event.shiftKey) void doCheck();
    else void doRun();
  }

  const lastCheckFailing = check !== null && check.summary.passed < check.summary.total;
  const submitHint =
    context === "assessment"
      ? "The hidden tests run when you hand in. Until then you only see Saved."
      : lastCheckFailing
        ? "You can submit with tests still Not Yet, but working code is needed to reach the mastery line."
        : "The hidden tests run again when you submit, and Claude reads your explanation.";

  return (
    <div className="challenge-sheet" onKeyDown={onKeyDown}>
      <div className="challenge-grid relative overflow-clip rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgb(23_32_30/0.04),0_18px_40px_-30px_rgb(23_32_30/0.35)]">
        {/* Brief: the prompt and the examples. */}
        <div className="challenge-brief space-y-6 px-5 pt-6 sm:px-7">
          <div className="text-[1.25rem] leading-snug font-extrabold tracking-[-0.02em]">
            {prompt}
          </div>
          <ul className="flex flex-wrap gap-1.5 text-xs font-semibold">
            <li className="rounded-full bg-teal-soft px-2.5 py-1 text-teal-ink">
              {challenge.task === "fix" ? "Fix the bug" : "Write the code"}
            </li>
            <li className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
              {challenge.mode === "stdout" ? (
                "Checked by what it prints"
              ) : (
                <>
                  Entry: <code className="font-mono">{challenge.entry}</code>
                </>
              )}
            </li>
            <li className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
              {challenge.hiddenTestCount} hidden{" "}
              {challenge.hiddenTestCount === 1 ? "test" : "tests"}
            </li>
          </ul>
          <Examples
            code={challenge}
            outcomes={run?.examples ?? null}
            stale={run !== null && run.code !== code}
          />
        </div>

        {/* Editor: sticky beside the brief on wide screens, between brief and results when stacked.
            The editor and its console are one dark code surface; the key hints sit below them. */}
        <div className="challenge-editor lg:border-l lg:border-border">
          <div className="lg:sticky lg:top-0">
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-2">
              <span
                id={`${id}-editor-label`}
                className="mr-auto inline-flex items-center gap-2 text-[0.8125rem] font-semibold text-muted-foreground"
              >
                <span className="rounded-full bg-teal-soft px-2.5 py-0.5 text-xs font-bold text-teal-ink">
                  {LANGUAGE_LABEL[challenge.language]}
                </span>
                <span className="sr-only sm:not-sr-only">Your code</span>
              </span>
              {confirmingReset ? (
                <span
                  role="alertdialog"
                  aria-labelledby={`${id}-reset-q`}
                  className="inline-flex items-center gap-1.5"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setConfirmingReset(false);
                  }}
                >
                  <span id={`${id}-reset-q`} className="text-sm font-semibold">
                    Back to the starter?
                  </span>
                  <Button type="button" size="sm" variant="destructive" onClick={reset}>
                    Reset
                  </Button>
                  <Button
                    ref={keepRef}
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmingReset(false)}
                  >
                    Keep my code
                  </Button>
                </span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmingReset(true)}
                  disabled={code === challenge.starter || busy !== null}
                >
                  Reset
                </Button>
              )}
              {canCheck ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void doCheck()}
                  disabled={busy !== null || pending}
                  aria-keyshortcuts={isMac ? "Meta+Shift+Enter" : "Control+Shift+Enter"}
                >
                  {busy === "check" ? "Checking..." : "Check"}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                onClick={() => void doRun()}
                disabled={busy !== null || pending}
                aria-keyshortcuts={isMac ? "Meta+Enter" : "Control+Enter"}
              >
                {busy === "run" ? "Running..." : "Run"}
              </Button>
            </div>

            <div className="h-[20rem] overflow-hidden lg:h-[min(28rem,calc(100svh-16rem))]">
              <CodeEditor
                value={code}
                onChange={editCode}
                language={challenge.language}
                onRun={() => void doRun()}
                onCheck={canCheck ? () => void doCheck() : undefined}
                labelledBy={`${id}-editor-label`}
                describedBy={`${id}-editor-hint`}
              />
            </div>

            <ConsolePanel state={consoleState} rules={rules} language={challenge.language} />

            <p
              id={`${id}-editor-hint`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-muted px-3 py-1.5 text-[0.75rem] text-muted-foreground"
            >
              <span>
                <span className="kbd">{mod}</span> <span className="kbd">Enter</span> runs
              </span>
              {canCheck ? (
                <span>
                  <span className="kbd">{mod}</span> <span className="kbd">Shift</span>{" "}
                  <span className="kbd">Enter</span> checks
                </span>
              ) : null}
              <span>
                <span className="kbd">Tab</span> indents; <span className="kbd">Esc</span> then{" "}
                <span className="kbd">Tab</span> leaves the editor
              </span>
            </p>
          </div>
        </div>

        {/* Work: notes, hidden test results and the explanation. */}
        <div className="challenge-work space-y-6 px-5 pt-2 pb-6 sm:px-7">
          {restored || challenge.language === "typescript" ? (
            <ul className="space-y-1 text-sm text-muted-foreground">
              {restored ? <li>Your draft from this browser is back in the editor.</li> : null}
              {challenge.language === "typescript" ? (
                <li>TypeScript types are not checked: the code runs with its types removed.</li>
              ) : null}
            </ul>
          ) : null}

          {actionError ? (
            <p role="alert" className="text-sm text-destructive">
              {actionError}
            </p>
          ) : null}

          {check ? (
            <HiddenTests
              summary={check.summary}
              language={challenge.language}
              rules={rules}
              stale={check.code !== code}
            />
          ) : canCheck ? (
            <p className="text-sm text-muted-foreground">
              <span className="font-bold text-foreground">Hidden tests. </span>
              Check runs all {challenge.hiddenTestCount} as often as you like. Nothing is recorded
              until you submit.
            </p>
          ) : null}

          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
            aria-busy={pending}
            className="space-y-3 border-t border-border pt-5"
          >
            <label htmlFor={`${id}-explanation`} className="block">
              <span className="text-[1.0625rem] font-bold">Why does your code work?</span>
              <span className="mt-0.5 block text-sm text-muted-foreground">
                In your own words, at least {rules.minWords} words. Tie it to the idea, not just
                what each line does.
              </span>
            </label>
            <Textarea
              id={`${id}-explanation`}
              name="explanation"
              rows={4}
              value={explanation}
              onChange={(event) => editExplanation(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
                  event.preventDefault(); // here Cmd/Ctrl+Enter submits, not runs
                  submit();
                }
              }}
              readOnly={pending}
              aria-invalid={tooLong ? true : undefined}
              aria-describedby={`${id}-words`}
              className="rounded-[0.875rem] border-[1.5px] bg-card px-4 py-3 text-base leading-relaxed focus-visible:border-primary md:text-base"
            />
            <p
              id={`${id}-words`}
              className={cn(
                "text-right text-xs font-semibold tabular-nums",
                tooLong
                  ? "text-destructive"
                  : enoughWords
                    ? "text-status-ready"
                    : "text-muted-foreground",
              )}
            >
              {words} / {rules.minWords} words
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="lg" disabled={!canSubmit}>
                {pending ? (
                  <>
                    <span
                      aria-hidden
                      className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
                    />
                    {labels?.pending ?? "Grading..."}
                  </>
                ) : (
                  (labels?.submit ?? "Submit code and explanation")
                )}
              </Button>
              <span className="text-sm text-muted-foreground">
                <span className="kbd">{mod}</span> <span className="kbd">Enter</span> in the box
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{submitHint}</p>
            {pending && context === "practice" ? (
              <p role="status" className="text-sm text-muted-foreground">
                Running the hidden tests and reading your explanation. A few seconds.
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </form>
        </div>
      </div>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
    </div>
  );
}
