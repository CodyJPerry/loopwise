// Focus mode furniture shared by the quiz, practice, assessment and review runners. The header is
// hidden on these routes (lib/focus-route.ts); the runner shows FocusBar (Exit plus progress) and
// these pieces. ExitBar is FocusBar's exit-only mode, for pages with nothing to count yet.
import { FocusBar, type SegmentState } from "@/components/coach/focus-bar";
import { cn } from "@/lib/utils";

/** The centred answering column (C4 is 760 px wide). */
export const FOCUS_COLUMN = "mx-auto w-full max-w-[47.5rem]";

/** The question itself: large, heavy, tight. */
export const PROMPT_TEXT =
  "text-[1.3125rem] leading-snug font-bold tracking-[-0.02em] sm:text-[1.5rem] [&_pre]:text-[0.875rem] [&_pre]:font-normal [&_pre]:tracking-normal";

/** Exit only, for waiting and outcome screens: FocusBar in its exit-only mode. */
export function ExitBar({ exit }: { exit: { href: string; label: string } }) {
  return <FocusBar exit={exit} />;
}

/** The line above a question: concept chips, where it comes from, and an optional right side. */
export function QuestionMeta({
  concepts,
  detail,
  aside,
}: {
  concepts: string[];
  detail?: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[0.8125rem] text-muted-foreground">
      {concepts.map((name) => (
        <span key={name} className="rounded-full bg-teal-soft px-2.5 py-1 font-bold text-teal-ink">
          {name}
        </span>
      ))}
      {detail ? <span>{detail}</span> : null}
      {aside ? <span className="ml-auto">{aside}</span> : null}
    </div>
  );
}

/** Kind of question, as a small bold label ("Explain why"). */
export function KindLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-[0.8125rem] font-bold text-primary">{children}</p>;
}

type JumpProps = {
  /** One entry per question. */
  states: SegmentState[];
  /** Spoken label per question, for example "Question 2, saved". */
  labelFor: (index: number) => string;
  onSelect: (index: number) => void;
  /** The last stop after the questions (Summary, Hand in). */
  end: { label: string; current: boolean; onSelect: () => void };
  disabled?: boolean;
};

/** Jump to any question: numbered discs under the card, so the top stays one bar. */
export function QuestionJump({ states, labelFor, onSelect, end, disabled }: JumpProps) {
  return (
    <nav aria-label="Questions" className="flex flex-wrap items-center gap-1.5">
      {states.map((state, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onSelect(i)}
          disabled={disabled}
          aria-current={state === "current" ? "step" : undefined}
          aria-label={labelFor(i)}
          className={cn(
            "flex size-7 items-center justify-center rounded-full text-xs font-bold tabular-nums transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/35 motion-reduce:transition-none",
            state === "current" && "bg-primary text-primary-foreground",
            state === "done" && "bg-teal-soft text-teal-ink hover:bg-teal-mid/40",
            state === "todo" &&
              "border border-border text-muted-foreground hover:border-primary/50",
          )}
        >
          {i + 1}
        </button>
      ))}
      <button
        type="button"
        onClick={end.onSelect}
        disabled={disabled}
        aria-current={end.current ? "step" : undefined}
        className={cn(
          "ml-1.5 rounded-full px-3 py-1 text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/35",
          end.current
            ? "bg-teal-soft text-teal-ink"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        {end.label}
      </button>
    </nav>
  );
}

/** A waiting card (questions being written): pulsing dot, one line, a detail. */
export function WaitingCard({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div role="status" className="space-y-1.5 rounded-xl border border-border bg-card p-5 sm:p-6">
      <p className="flex items-center gap-2.5 text-[1.0625rem] font-bold">
        <span
          aria-hidden
          className="size-2 animate-pulse rounded-full bg-status-busy motion-reduce:animate-none"
        />
        {title}
      </p>
      {children ? <div className="text-sm text-muted-foreground">{children}</div> : null}
    </div>
  );
}

/** Score band words and fills in Coach tones. Not Yet is a stage: amber, never red. */
export const BAND_TEXT = {
  ready: "text-status-ready",
  busy: "text-foreground",
  action: "text-status-action",
  failed: "text-status-busy",
} as const;
export const BAND_BG = {
  ready: "bg-primary",
  busy: "bg-teal-mid",
  action: "bg-status-action",
  failed: "bg-status-busy",
} as const;
