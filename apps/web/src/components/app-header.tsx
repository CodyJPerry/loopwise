"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ThemeSwitch } from "@/components/theme-switch";
import { isFocusRoute } from "@/lib/focus-route";
import { cn } from "@/lib/utils";

type NavItem = { href: string; label: string; matches: (path: string) => boolean };

const NAV: NavItem[] = [
  { href: "/", label: "Today", matches: (p) => p === "/" || p.startsWith("/review") },
  { href: "/programs", label: "Programs", matches: (p) => p.startsWith("/programs") },
  {
    href: "/topics",
    label: "Topics",
    matches: (p) => p.startsWith("/topics") || p.startsWith("/sources"),
  },
  { href: "/progress", label: "Progress", matches: (p) => p.startsWith("/progress") },
  { href: "/library", label: "Library", matches: (p) => p.startsWith("/library") },
];

/** The current nav item for a path, or undefined (for example on the not-found page). */
export function activeNavHref(pathname: string): string | undefined {
  return NAV.find((item) => item.matches(pathname))?.href;
}

/**
 * Wordmark plus the Today, Programs, Topics, Progress and Library pills. Renders nothing on focus routes (quiz,
 * practice, assessment, an open review session): the runner shows its own Exit link there.
 */
export function AppHeader({ appName }: { appName: string }) {
  const pathname = usePathname();
  const search = useSearchParams();
  if (isFocusRoute(pathname, new URLSearchParams(search.toString()))) return null;
  const active = activeNavHref(pathname);

  return (
    <header className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-5 pt-6 pb-2 sm:px-8 lg:px-16 lg:pt-10">
      <Link
        href="/"
        className="rounded-md text-lg font-extrabold tracking-[-0.02em] lowercase hover:text-foreground"
      >
        {appName}
      </Link>
      {/*
        Five pills fit a 390 px screen with the tighter mobile padding; narrower ones scroll.
        Below sm the nav takes its own row, so the theme switch sits beside the wordmark.
      */}
      <nav
        aria-label="Main"
        className="order-last -m-0.5 flex w-full sm:order-none sm:w-auto max-w-[calc(100%+0.25rem)] min-w-0 gap-0.5 overflow-x-auto p-0.5 [scrollbar-width:none] sm:gap-1.5"
      >
        {NAV.map((item) => {
          const current = item.href === active;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "shrink-0 rounded-full px-2.5 py-2 text-[0.8125rem] whitespace-nowrap transition-colors sm:px-3.5 sm:text-sm",
                current
                  ? "bg-teal-soft font-semibold text-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
      <ThemeSwitch className="ml-auto" />
    </header>
  );
}
