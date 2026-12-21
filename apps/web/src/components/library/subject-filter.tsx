import Link from "next/link";
import { Search } from "lucide-react";
import type { SubjectCount } from "@/lib/library-view";
import { displaySubject } from "@/lib/subjects";
import { cn } from "@/lib/utils";

/** The Sources tab of Learn, with the subject and search kept in the URL. */
export function libraryHref(subject: string | null, query: string): string {
  const params = new URLSearchParams({ tab: "sources" });
  if (subject) params.set("subject", subject);
  if (query) params.set("q", query);
  return `/learn?${params.toString()}`;
}

const CHIP =
  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * Subject chips (links, so the filter lives in the URL and survives a reload) and a search box
 * that keeps the chosen subject. Plain GET form: no client JavaScript needed.
 */
export function SubjectFilter({
  subjects,
  active,
  query,
  total,
}: {
  subjects: SubjectCount[];
  active: string | null;
  query: string;
  total: number;
}) {
  return (
    <div className="space-y-4">
      <form action="/learn" method="get" role="search" className="relative">
        <input type="hidden" name="tab" value="sources" />
        {active ? <input type="hidden" name="subject" value={active} /> : null}
        <label htmlFor="library-q" className="sr-only">
          Search the library
        </label>
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-muted"
        />
        <input
          id="library-q"
          type="search"
          name="q"
          defaultValue={query}
          placeholder="Search titles, sites and notes"
          className="h-11 w-full rounded-full border border-input bg-card pr-4 pl-10 text-[0.9375rem] outline-none placeholder:text-ink-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        />
      </form>
      <nav aria-label="Filter by subject">
        <ul className="flex flex-wrap gap-2">
          <li>
            <Link
              href={libraryHref(null, query)}
              aria-current={active === null ? "page" : undefined}
              className={cn(
                CHIP,
                active === null
                  ? "bg-foreground font-semibold text-background"
                  : "border border-border bg-card hover:border-primary/40",
              )}
            >
              All <span className="tabular-nums opacity-75">{total}</span>
            </Link>
          </li>
          {subjects.map(({ subject, count }) => {
            const current = active === subject;
            return (
              <li key={subject}>
                <Link
                  href={libraryHref(current ? null : subject, query)}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    CHIP,
                    current
                      ? "bg-primary font-semibold text-primary-foreground"
                      : "border border-border bg-card hover:border-primary/40",
                  )}
                >
                  {displaySubject(subject)}
                  <span className="tabular-nums opacity-75">{count}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
