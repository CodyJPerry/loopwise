/** Skeleton in the review page's rhythm: a heading, then one card on a small stack. */
export default function ReviewLoading() {
  return (
    <div className="space-y-10" aria-busy="true" aria-label="Loading review">
      <div className="h-4 w-32 animate-pulse rounded bg-muted" />
      <div className="space-y-3">
        <div className="h-12 w-48 animate-pulse rounded bg-muted" />
        <div className="h-5 w-2/3 animate-pulse rounded bg-muted" />
      </div>
      <div className="h-72 animate-pulse rounded-md bg-muted/60" />
    </div>
  );
}
