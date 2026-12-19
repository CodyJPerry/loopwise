import Link from "next/link";

export type Crumb = { label: string; href?: string };

/** "All topics / Closures / Module 1". The last crumb is the current page and is not a link. */
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-baseline gap-x-2 gap-y-1 font-mono text-xs tracking-wide text-muted-foreground uppercase">
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${item.label}-${i}`} className="flex min-w-0 items-baseline gap-2">
              {item.href && !last ? (
                <Link href={item.href} className="truncate hover:text-foreground hover:underline">
                  {item.label}
                </Link>
              ) : (
                <span
                  aria-current={last ? "page" : undefined}
                  className="truncate text-foreground/80"
                >
                  {item.label}
                </span>
              )}
              {last ? null : (
                <span aria-hidden className="text-foreground/30">
                  /
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** The trail every page under a topic starts from. */
export function topicCrumbs(topic: { id: string; title: string }): Crumb[] {
  return [
    { label: "All topics", href: "/" },
    { label: topic.title, href: `/topics/${topic.id}` },
  ];
}
