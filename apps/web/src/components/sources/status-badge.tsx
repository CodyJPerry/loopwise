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

/** A pencilled status mark: a dot plus a mono label. Busy states pulse. */
export function StatusBadge({ status }: { status: SourceStatus }) {
  const { label, hint, tone, busy } = STATUS[status];
  return (
    <span
      title={hint}
      data-status={status}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-current/30 px-2 py-0.5 font-mono text-[0.68rem] tracking-wide uppercase",
        tone,
      )}
    >
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full bg-current", busy && "animate-pulse")}
      />
      {label}
      <span className="sr-only">: {hint}</span>
    </span>
  );
}
