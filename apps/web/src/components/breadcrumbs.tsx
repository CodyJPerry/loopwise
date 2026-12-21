import Link from "next/link";

export type Crumb = { label: string; href?: string };

/** "Learn / Closures / Module 1". The last crumb is the current page and is not a link. */
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-sm font-medium text-muted-foreground">
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${item.label}-${i}`} className="flex min-w-0 items-baseline gap-1.5">
              {item.href && !last ? (
                <Link
                  href={item.href}
                  className="truncate rounded-sm hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {item.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className="truncate">
                  {item.label}
                </span>
              )}
              {last ? null : (
                <span aria-hidden className="text-locked">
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

/** The root crumb for every topic, source and program page: they all live under Learn. */
export const LEARN_CRUMB: Crumb = { label: "Learn", href: "/learn" };

/** Where a course topic sits: enough to name its program and position in the trail. */
export type CourseCrumb = {
  programId: string;
  programTitle: string;
  position: number;
  /** A companion program's courses are the course's sections: "Section n", not "Course n". */
  companion?: boolean;
};

/**
 * The trail every page under a topic starts from: "Learn / {title}", or for a course topic
 * "Learn / {program} / Course {n}" ("Section {n}" in a companion program). The last crumb links to the topic page itself.
 */
export function topicCrumbs(
  topic: { id: string; title: string },
  course?: CourseCrumb | null,
): Crumb[] {
  const topicHref = `/topics/${topic.id}`;
  if (course) {
    return [
      LEARN_CRUMB,
      { label: course.programTitle, href: `/programs/${course.programId}` },
      { label: `${course.companion ? "Section" : "Course"} ${course.position}`, href: topicHref },
    ];
  }
  return [
    LEARN_CRUMB,
    { label: topic.title, href: topicHref },
  ];
}
