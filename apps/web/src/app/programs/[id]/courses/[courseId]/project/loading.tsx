/** Skeleton in the project page's rhythm: the header, then the brief and the submit panel. */
export default function ProjectLoading() {
  return (
    <div className="space-y-10" aria-busy="true" aria-label="Loading project">
      <div className="space-y-3">
        <div className="h-4 w-48 animate-pulse rounded bg-muted" />
        <div className="h-12 w-80 max-w-full animate-pulse rounded-lg bg-muted" />
        <div className="h-5 w-64 max-w-full animate-pulse rounded bg-muted" />
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-12">
        <div className="space-y-6">
          <div className="h-72 animate-pulse rounded-xl border border-border bg-card" />
          <div className="h-56 animate-pulse rounded-xl border border-border bg-card" />
        </div>
        <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />
      </div>
    </div>
  );
}
