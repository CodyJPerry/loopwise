import { cn } from "@/lib/utils";

type MeterProps = {
  /** 0 to 1. */
  value: number;
  /** Accessible name, for example "Lexical scoping mastery". */
  label: string;
  /** A tick in the foreground colour at this value (0 to 1), for example the mastery threshold from config. */
  threshold?: number;
  /** Spoken value; defaults to "53%" plus the threshold when there is one. */
  valueText?: string;
  className?: string;
};

const pct = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100);

/** A thin teal bar with an optional threshold tick (mastery at the configured score). */
export function Meter({ value, label, threshold, valueText, className }: MeterProps) {
  const now = pct(value);
  const spoken =
    valueText ?? `${now}%${threshold !== undefined ? `, needs ${pct(threshold)}%` : ""}`;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={now}
      aria-valuetext={spoken}
      className={cn("relative h-2 rounded-full bg-muted", className)}
    >
      <div
        className="absolute inset-y-0 left-0 rounded-full bg-primary"
        style={{ width: `${now === 0 ? 0 : Math.max(now, 2)}%` }}
      />
      {threshold !== undefined ? (
        <div
          aria-hidden
          className="absolute -top-[3px] -bottom-[3px] w-0.5 -translate-x-1/2 rounded-full bg-foreground"
          style={{ left: `${pct(threshold)}%` }}
        />
      ) : null}
    </div>
  );
}
