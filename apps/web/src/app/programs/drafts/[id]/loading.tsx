/** Skeleton in the draft page's rhythm: the header, the goal card and the course spine. */
export default function DraftLoading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading draft">
      <div className="space-y-3">
        <div className="h-4 w-20 animate-pulse rounded bg-muted" />
        <div className="h-3 w-48 animate-pulse rounded bg-muted" />
        <div className="h-12 w-72 animate-pulse rounded-lg bg-muted" />
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-12">
        <div className="space-y-4">
          <div className="h-40 animate-pulse rounded-2xl border border-border bg-card" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-4">
              <div className="size-11 shrink-0 animate-pulse rounded-full bg-muted" />
              <div className="h-48 flex-1 animate-pulse rounded-xl border border-border bg-card" />
            </div>
          ))}
        </div>
        <div className="h-56 animate-pulse rounded-xl border border-border bg-card" />
      </div>
    </div>
  );
}
