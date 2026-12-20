/** Skeleton in the Programs page's rhythm: a heading, then program cards in two columns. */
export default function ProgramsLoading() {
  return (
    <div className="space-y-10" aria-busy="true" aria-label="Loading programs">
      <div className="space-y-3">
        <div className="h-12 w-52 animate-pulse rounded-lg bg-muted" />
        <div className="h-5 w-2/3 animate-pulse rounded bg-muted" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="h-60 animate-pulse rounded-xl border border-border bg-card" />
        ))}
      </div>
    </div>
  );
}
