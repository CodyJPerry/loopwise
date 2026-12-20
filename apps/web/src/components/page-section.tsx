// Shared page furniture for the Coach layout: a titled card section, a quiet placeholder for
// things that do not exist yet, and a per-section load error.
import { cn } from "@/lib/utils";

export { settled } from "@/lib/settled";

type SectionProps = {
  /**
   * Position on the page. Optional: it only seeds the fallback anchor (`section-<n>`) and the
   * reveal stagger, and is never shown.
   */
  number?: number;
  title: string;
  aside?: React.ReactNode;
  /** A stable id for links (#path, #mastery), so reordering sections never breaks them. */
  anchor?: string;
  /** Plain (no card): for sections that hold their own cards, such as a list of step cards. */
  plain?: boolean;
  className?: string;
  children: React.ReactNode;
};

export function Section({
  number,
  title,
  aside,
  anchor,
  plain = false,
  className,
  children,
}: SectionProps) {
  const headingId = anchor ?? `section-${number ?? title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "reveal",
        !plain && "rounded-xl border border-border bg-card p-5 sm:p-6",
        className,
      )}
      style={{ "--i": number ?? 0 } as React.CSSProperties}
    >
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="scroll-mt-24 text-[1.0625rem] font-bold tracking-[-0.01em]">
          {title}
        </h2>
        {aside ? <div className="text-sm text-muted-foreground">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Something that will exist later: a dashed outline, like a locked or later item. */
export function Placeholder({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border-[1.5px] border-dashed border-locked px-5 py-4 text-sm text-muted-foreground">
      {children}
    </p>
  );
}

export function SectionError({ what }: { what: string }) {
  return (
    <p
      role="alert"
      className="rounded-xl border border-destructive/30 bg-destructive/5 px-5 py-4 text-sm text-destructive"
    >
      The {what} could not be loaded. Reload the page to try again; the server log has the details.
    </p>
  );
}
