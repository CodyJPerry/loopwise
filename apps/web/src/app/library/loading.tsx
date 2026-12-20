/** Skeleton in the Library page's rhythm: a heading, entry cards, then the side column cards. */
export default function LibraryLoading() {
  return (
    <div className="space-y-10" aria-busy="true" aria-label="Loading library">
      <div className="space-y-3">
        <div className="h-12 w-44 animate-pulse rounded-lg bg-muted" />
        <div className="h-5 w-2/3 animate-pulse rounded bg-muted" />
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-12">
        <div className="space-y-3">
          <div className="h-11 animate-pulse rounded-full bg-muted" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-36 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
        <div className="space-y-5">
          <div className="h-96 animate-pulse rounded-2xl border border-border bg-card" />
          <div className="h-40 animate-pulse rounded-2xl border border-border bg-card" />
        </div>
      </div>
    </div>
  );
}
