import { cn } from "@/lib/utils";
import type { SourceStatus } from "@/lib/source-limits";

const STATUS: Record<SourceStatus, { label: string; hint: string; tone: string; busy?: boolean }> =
  {
    pending: { label: "Queued", hint: "Waiting for the worker", tone: "text-status-idle" },
    fetching: {
      label: "Fetching",
      hint: "Downloading the source",
      tone: "text-status-busy",
      busy: true,
    },
    needs_transcript: {
      label: "Needs transcript",
      hint: "No captions found. Paste a transcript to continue",
      tone: "text-status-action",
    },
    chunking: {
      label: "Chunking",
      hint: "Splitting into cited passages",
      tone: "text-status-busy",
      busy: true,
    },
    ready: { label: "Ready", hint: "Read and split into passages", tone: "text-status-ready" },
    failed: { label: "Failed", hint: "Could not be read", tone: "text-status-failed" },
  };

/** A status pill: a dot plus the word. Busy states pulse. */
export function StatusBadge({ status }: { status: SourceStatus }) {
  const { label, hint, tone, busy } = STATUS[status];
  return (
    <span
      title={hint}
      data-status={status}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-current/8 px-2.5 text-xs font-semibold whitespace-nowrap",
        tone,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full bg-current",
          busy && "animate-pulse motion-reduce:animate-none",
        )}
      />
      {label}
      <span className="sr-only">: {hint}</span>
    </span>
  );
}
