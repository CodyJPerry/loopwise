// predict_output: the program to read, the numbered answer area, and the line-by-line comparison
// after grading. No hooks here, so the program and the comparison render from server components
// too; the answer area is controlled by QuestionForm.
import { RichTextView } from "@/components/rich-text";
import { countPrintedLines, PREDICT_RUN_COMMAND, predictLineRows } from "@/lib/predict";
import { plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { QuestionItem, RichAttemptResult } from "@/lib/quiz";

const caption = "text-[0.8125rem] font-bold";

/** The program the learner reads, with how many lines it prints. Shown before and after answering. */
export function PredictProgram({ item }: { item: Pick<QuestionItem, "predict" | "rich"> }) {
  const predict = item.predict;
  if (!predict || !item.rich.program) return null;
  return (
    <figure className="space-y-1.5">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className={caption}>The program</span>
        <span className="text-[0.8125rem] text-muted-foreground">
          prints {plural(predict.lineCount, "line")}
        </span>
      </figcaption>
      <RichTextView value={item.rich.program} />
    </figure>
  );
}

type PredictAnswerProps = {
  id: string;
  ref?: React.Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (value: string) => void;
  lineCount: number;
  language: NonNullable<QuestionItem["predict"]>["language"];
  readOnly: boolean;
  invalid: boolean;
  describedBy: string;
};

/**
 * A console strip: a numbered gutter with one slot per printed line and a monospace textarea that
 * grows with the answer, so the gutter always lines up and nothing scrolls inside it.
 */
export function PredictAnswer({
  id,
  ref,
  value,
  onChange,
  lineCount,
  language,
  readOnly,
  invalid,
  describedBy,
}: PredictAnswerProps) {
  const rows = Math.max(lineCount, value.split("\n").length);
  const typed = countPrintedLines(value);
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-semibold">
        Exact output, one line per printed line{" "}
        <span className="font-medium text-muted-foreground">
          (prints {plural(lineCount, "line")})
        </span>
      </label>
      <div className="overflow-hidden rounded-[0.875rem] border-[1.5px] border-input bg-card focus-within:border-primary focus-within:ring-3 focus-within:ring-ring/20">
        <p
          aria-hidden
          className="border-b border-border bg-muted px-3 py-1.5 font-mono text-[0.75rem] text-muted-foreground select-none"
        >
          <span className="text-primary">$</span> {PREDICT_RUN_COMMAND[language]}
        </p>
        <div className="flex font-mono text-[0.9375rem] leading-6">
          <ol
            aria-hidden
            className="shrink-0 bg-muted py-3 pr-2.5 pl-3 text-right text-ink-muted select-none"
          >
            {Array.from({ length: rows }, (_, i) => (
              <li
                key={i}
                className={cn("h-6 tabular-nums", i >= lineCount && "text-status-action")}
              >
                {i < lineCount ? i + 1 : "+"}
              </li>
            ))}
          </ol>
          <textarea
            ref={ref}
            id={id}
            name="output"
            rows={rows}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            readOnly={readOnly}
            aria-invalid={invalid ? true : undefined}
            aria-describedby={describedBy}
            className="min-w-0 flex-1 resize-none overflow-x-auto overflow-y-hidden bg-transparent px-3.5 py-3 whitespace-pre outline-none"
          />
        </div>
      </div>
      <p
        id={describedBy}
        className={cn(
          "mt-1.5 flex justify-between gap-4 text-xs",
          invalid ? "text-destructive" : "text-muted-foreground",
        )}
      >
        <span>Spaces, case and quotes count. Trailing spaces do not.</span>
        <span className="shrink-0">
          {typed} of {plural(lineCount, "line")}
        </span>
      </p>
    </div>
  );
}

const STATUS_TEXT = {
  match: "Matches",
  differs: "Differs",
  missing: "Missing",
  extra: "Extra",
} as const;

/** One line as typed or printed: whitespace kept visible, a blank line named. */
function Line({ text }: { text: string | null }) {
  if (text === null) return <span className="font-sans text-ink-muted">no line</span>;
  if (text === "") return <span className="font-sans text-ink-muted">blank line</span>;
  return <span className="whitespace-pre">{text}</span>;
}

/** Yours against the real output, one row per line, marked in words and icons, not colour alone. */
export function PredictComparison({ result }: { result: RichAttemptResult }) {
  const details = result.predict;
  if (!details) return null;
  const rows = predictLineRows(details.lines);
  const exact = details.matched === details.total && details.lines.length === details.total;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className={caption}>Your output against the real one</p>
        <p
          className={cn(
            "text-[0.9375rem] font-bold",
            exact ? "text-status-ready" : "text-status-busy",
          )}
        >
          {details.matched} of {plural(details.total, "line")} match
        </p>
      </div>
      <div className="overflow-x-auto rounded-[0.875rem] border border-border bg-background">
        <table className="w-full border-collapse font-mono text-[0.82rem]">
          <caption className="sr-only">
            Line by line: what you typed and what the program prints
          </caption>
          <thead>
            <tr className="border-b border-border text-left font-sans text-xs text-muted-foreground">
              <th scope="col" className="w-8 py-2 pr-1 pl-3 font-normal">
                <span className="sr-only">Line</span>#
              </th>
              <th scope="col" className="px-3 py-2 font-normal">
                You wrote
              </th>
              <th scope="col" className="px-3 py-2 font-normal">
                It prints
              </th>
              <th scope="col" className="py-2 pr-3 pl-1 text-right font-normal">
                <span className="sr-only">Result</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.number}
                className={cn(
                  "border-b border-border/60 align-top last:border-b-0",
                  row.status !== "match" && "bg-status-busy/5",
                )}
              >
                <td className="py-1.5 pr-1 pl-3 text-muted-foreground tabular-nums">
                  {row.number}
                </td>
                <td
                  className={cn(
                    "px-3 py-1.5",
                    row.status !== "match" && row.got !== null && "text-status-busy",
                  )}
                >
                  <Line text={row.got} />
                </td>
                <td className="px-3 py-1.5">
                  <Line text={row.expected} />
                </td>
                <td
                  className={cn(
                    "py-1.5 pr-3 pl-1 text-right font-sans text-xs font-semibold whitespace-nowrap",
                    row.status === "match" ? "text-status-ready" : "text-status-busy",
                  )}
                >
                  <span aria-hidden className="mr-1">
                    {row.status === "match" ? "✓" : "✗"}
                  </span>
                  {STATUS_TEXT[row.status]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
