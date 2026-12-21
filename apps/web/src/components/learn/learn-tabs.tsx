import Link from "next/link";
import { cn } from "@/lib/utils";

export const LEARN_TABS = ["learning", "sources"] as const;
export type LearnTab = (typeof LEARN_TABS)[number];

const TAB_LABEL: Record<LearnTab, string> = { learning: "Learning", sources: "Sources" };

export const tabId = (tab: LearnTab) => `learn-tab-${tab}`;
export const panelId = (tab: LearnTab) => `learn-panel-${tab}`;

/** The href of a tab with no filters: Learning is the bare page. */
export const tabHref = (tab: LearnTab) => (tab === "learning" ? "/learn" : "/learn?tab=sources");

/**
 * Learning and Sources as links (URL state), so back, refresh and the old-page redirects all land
 * on the right tab. Marked up as a tablist: only the active tab's panel is rendered, so only that
 * tab carries aria-controls.
 */
export function LearnTabs({
  active,
  counts,
}: {
  active: LearnTab;
  /** Optional small count after a label, for example sources waiting for review. */
  counts?: Partial<Record<LearnTab, number>>;
}) {
  return (
    <div
      role="tablist"
      aria-label="Learn"
      className="flex items-center gap-1.5 border-b border-border pb-2.5"
    >
      {LEARN_TABS.map((tab) => {
        const selected = tab === active;
        const count = counts?.[tab];
        return (
          <Link
            key={tab}
            id={tabId(tab)}
            href={tabHref(tab)}
            role="tab"
            aria-selected={selected}
            aria-controls={selected ? panelId(tab) : undefined}
            scroll={false}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full px-4.5 text-[0.9375rem] font-semibold transition-colors",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              selected
                ? "bg-teal-soft text-teal-ink"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {TAB_LABEL[tab]}
            {count ? (
              <span className="rounded-full bg-status-busy/15 px-2 py-0.5 text-xs font-semibold text-status-busy tabular-nums">
                {count}
                <span className="sr-only"> to review</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}

const CHIP =
  "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export type FilterChip = { key: string; label: string; href: string; count?: number };

/** Filter chips as links: the filter lives in the URL. The current one is marked aria-current. */
export function FilterChips({
  label,
  chips,
  active,
}: {
  /** Accessible name of the group, for example "Show". */
  label: string;
  chips: FilterChip[];
  active: string;
}) {
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap gap-2">
        {chips.map((chip) => {
          const current = chip.key === active;
          return (
            <li key={chip.key}>
              <Link
                href={chip.href}
                scroll={false}
                aria-current={current ? "true" : undefined}
                className={cn(
                  CHIP,
                  current
                    ? "bg-primary font-semibold text-primary-foreground"
                    : "border border-border bg-card hover:border-primary/40",
                )}
              >
                {chip.label}
                {chip.count !== undefined ? (
                  <span className="tabular-nums opacity-75">{chip.count}</span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
