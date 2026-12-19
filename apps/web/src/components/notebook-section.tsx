// Shared page furniture for the notebook layout: numbered sections with the § mark hanging in
// the margin, quiet placeholders, per-section load errors.

export function Section({
  number,
  title,
  aside,
  anchor,
  children,
}: {
  number: number;
  title: string;
  aside?: React.ReactNode;
  /** A stable id for links (#path, #mastery), so renumbering sections never breaks them. */
  anchor?: string;
  children: React.ReactNode;
}) {
  const headingId = anchor ?? `section-${number}`;
  return (
    <section
      aria-labelledby={headingId}
      className="reveal relative"
      style={{ "--i": number } as React.CSSProperties}
    >
      <span className="marginalia top-1.5" aria-hidden>
        §{number}
      </span>
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2 id={headingId} className="scroll-mt-24 font-display text-2xl tracking-[-0.015em]">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Placeholder({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-dashed border-border px-4 py-5 text-muted-foreground italic">
      {children}
    </p>
  );
}

export function SectionError({ what }: { what: string }) {
  return (
    <p
      role="alert"
      className="rounded-md border border-destructive/30 px-4 py-4 text-destructive italic"
    >
      The {what} could not be loaded. Reload the page to try again; the server log has the details.
    </p>
  );
}

/**
 * Resolves to null instead of throwing, so one failed read shows its own section error instead
 * of taking down the whole page.
 */
export async function settled<T>(promise: Promise<T>, label: string): Promise<T | null> {
  try {
    return await promise;
  } catch (error) {
    console.error(`[page] ${label} failed:`, error);
    return null;
  }
}
