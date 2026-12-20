/** Skeleton in the Topics page's rhythm: a heading, then a grid of topic cards. */
export default function TopicsLoading() {
  return (
    <div className="space-y-12" aria-busy="true" aria-label="Loading topics">
      <div className="space-y-3">
        <div className="h-12 w-48 animate-pulse rounded-lg bg-muted" />
        <div className="h-5 w-2/3 animate-pulse rounded bg-muted" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-44 animate-pulse rounded-xl border border-border bg-card" />
        ))}
      </div>
    </div>
  );
}
