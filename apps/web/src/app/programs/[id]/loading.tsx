/** Skeleton in the program page's rhythm: header and meter, the course path, the side cards. */
export default function ProgramLoading() {
  return (
    <div className="space-y-10" aria-busy="true" aria-label="Loading program">
      <div className="space-y-3">
        <div className="h-4 w-24 animate-pulse rounded bg-muted" />
        <div className="h-12 w-64 animate-pulse rounded-lg bg-muted" />
        <div className="h-5 w-40 animate-pulse rounded bg-muted" />
        <div className="h-2 max-w-[28rem] animate-pulse rounded-full bg-muted" />
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
        <div className="space-y-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-4">
              <div className="size-11 shrink-0 animate-pulse rounded-full bg-muted" />
              <div className="h-28 flex-1 animate-pulse rounded-xl border border-border bg-card" />
            </div>
          ))}
        </div>
        <div className="space-y-5">
          <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />
          <div className="h-32 animate-pulse rounded-xl border border-border bg-card" />
        </div>
      </div>
    </div>
  );
}
