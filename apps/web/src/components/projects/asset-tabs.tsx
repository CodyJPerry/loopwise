"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type AssetPanel = { key: string; label: string; content: ReactNode };

/**
 * The brief's assets as tabs (Spec, Sample data, Starter README, Wireframe, Acceptance tests).
 * Panels are rendered on the server and handed in as nodes; this only switches between them.
 * Arrow keys, Home and End move between tabs (WAI-ARIA tabs pattern, manual activation is not
 * needed because switching is instant).
 */
export function AssetTabs({ panels }: { panels: AssetPanel[] }) {
  const id = useId();
  const [active, setActive] = useState(panels[0]?.key ?? "");
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = panels.length - 1;
    const next =
      event.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    setActive(panels[next]!.key);
    tabs.current[next]?.focus();
  }

  return (
    <div>
      <div
        role="tablist"
        aria-label="Project assets"
        className="-mx-1 flex gap-1 overflow-x-auto border-b border-border px-1"
      >
        {panels.map((panel, i) => {
          const selected = panel.key === active;
          return (
            <button
              key={panel.key}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${panel.key}`}
              aria-selected={selected}
              aria-controls={`${id}-panel-${panel.key}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(panel.key)}
              onKeyDown={(e) => onKey(e, i)}
              className={cn(
                "-mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                selected
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {panel.label}
            </button>
          );
        })}
      </div>
      {panels.map((panel) => (
        <div
          key={panel.key}
          role="tabpanel"
          id={`${id}-panel-${panel.key}`}
          aria-labelledby={`${id}-tab-${panel.key}`}
          hidden={panel.key !== active}
          tabIndex={0}
          className="pt-5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
        >
          {panel.content}
        </div>
      ))}
    </div>
  );
}
