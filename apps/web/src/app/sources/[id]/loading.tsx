/** Skeleton in the page's own rhythm: header, then cards. */
export default function SourceLoading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading source">
      <div className="h-4 w-24 animate-pulse motion-reduce:animate-none rounded bg-muted" />
      <div className="space-y-4">
        <div className="h-3 w-40 animate-pulse motion-reduce:animate-none rounded bg-muted" />
        <div className="h-12 w-3/4 animate-pulse motion-reduce:animate-none rounded bg-muted" />
        <div className="h-5 w-1/2 animate-pulse motion-reduce:animate-none rounded bg-muted" />
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-3">
          <div className="h-7 w-40 animate-pulse motion-reduce:animate-none rounded bg-muted" />
          <div className="h-20 animate-pulse motion-reduce:animate-none rounded-xl bg-muted/60" />
        </div>
      ))}
    </div>
  );
}
