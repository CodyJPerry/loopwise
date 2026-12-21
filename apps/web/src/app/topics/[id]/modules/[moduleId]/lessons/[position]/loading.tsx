/** Skeleton in the lesson page's rhythm: a 68ch column with the title, objectives and text. */
export default function LessonLoading() {
  return (
    <div className="mx-auto max-w-[68ch] space-y-8" aria-busy="true" aria-label="Loading lesson">
      <div className="space-y-3">
        <div className="h-4 w-48 animate-pulse rounded bg-muted" />
        <div className="h-11 w-4/5 animate-pulse rounded-lg bg-muted" />
        <div className="h-32 animate-pulse rounded-xl border border-border bg-card" />
      </div>
      {[0, 1].map((i) => (
        <div key={i} className="space-y-3">
          <div className="h-7 w-1/2 animate-pulse rounded bg-muted" />
          <div className="h-4 animate-pulse rounded bg-muted" />
          <div className="h-4 animate-pulse rounded bg-muted" />
          <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}
