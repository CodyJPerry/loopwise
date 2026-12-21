/** Skeleton in the Learn page's rhythm: heading, the add box, the tabs, then rows. */
export default function LearnLoading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading Learn">
      <div className="space-y-3">
        <div className="h-12 w-40 animate-pulse rounded-lg bg-muted" />
        <div className="h-5 w-2/3 animate-pulse rounded bg-muted" />
      </div>
      <div className="h-36 animate-pulse rounded-3xl border border-border bg-card" />
      <div className="flex gap-2 border-b border-border pb-2.5">
        <div className="h-11 w-28 animate-pulse rounded-full bg-muted" />
        <div className="h-11 w-24 animate-pulse rounded-full bg-muted" />
      </div>
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-28 animate-pulse rounded-[1.25rem] border border-border bg-card"
          />
        ))}
      </div>
    </div>
  );
}
