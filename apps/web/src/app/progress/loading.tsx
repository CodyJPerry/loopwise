/** Skeleton in the Progress page's rhythm: a heading, the week chart, then one card per topic. */
export default function ProgressLoading() {
  return (
    <div className="space-y-12" aria-busy="true" aria-label="Loading progress">
      <div className="space-y-3">
        <div className="h-12 w-56 animate-pulse rounded-lg bg-muted" />
        <div className="h-5 w-2/3 animate-pulse rounded bg-muted" />
      </div>
      <div className="h-72 animate-pulse rounded-2xl border border-border bg-card" />
      {[0, 1].map((i) => (
        <div key={i} className="h-56 animate-pulse rounded-xl border border-border bg-card" />
      ))}
    </div>
  );
}
