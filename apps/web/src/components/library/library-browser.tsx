"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { EntryCard } from "@/components/library/entry-card";
import type { LibraryEntry } from "@/server/services/library";
import { StartTopicDialog } from "@/components/library/start-topic-dialog";
import { Button } from "@/components/ui/button";

/**
 * The approved entries plus selection for "Start a topic". The selection is kept as ids and read
 * against `approved` (every approved entry, not only the filtered ones) on each render: it
 * survives switching the subject filter, and an entry archived or no longer approved drops out
 * of it, with its latest title. The sticky bar appears once anything is selected.
 */
export function LibraryBrowser({
  entries,
  approved,
  empty,
}: {
  /** The entries shown under the current filter. */
  entries: LibraryEntry[];
  /** Every approved entry, so a selection outside the filter is still valid. */
  approved: LibraryEntry[];
  /** Shown instead of the list when the filter matches nothing. */
  empty?: React.ReactNode;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [dialogOpen, setDialogOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);

  const toggle = useCallback((entry: LibraryEntry) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(entry.id)) next.delete(entry.id);
      else next.add(entry.id);
      return next;
    });
  }, []);

  // Only ids that are still approved count; stale ones (archived, rejected) are ignored.
  const byId = useMemo(() => new Map(approved.map((e) => [e.id, e])), [approved]);
  const chosen = [...selected].flatMap((id) => byId.get(id) ?? []);
  const shown = new Set(entries.map((e) => e.id));

  const closeDialog = useCallback(() => {
    setDialogOpen(false);
    opener.current?.focus();
  }, []);

  const count = chosen.length;
  const hiddenCount = chosen.filter((e) => !shown.has(e.id)).length;

  return (
    <>
      {entries.length === 0 ? (
        empty
      ) : (
        <ul className="space-y-3">
          {entries.map((entry) => (
            <EntryCard
              key={entry.id}
              entry={entry}
              selected={selected.has(entry.id) && byId.has(entry.id)}
              onToggle={toggle}
            />
          ))}
        </ul>
      )}

      <div
        role="region"
        aria-label="Selection"
        aria-live="polite"
        className={
          count > 0
            ? "sticky bottom-4 z-20 mt-6 flex flex-wrap items-center gap-3 rounded-2xl bg-ink-panel px-4 py-3 text-ink-panel-foreground shadow-[0_18px_40px_-18px_rgb(23_32_30/0.6)] sm:px-5"
            : "sr-only"
        }
      >
        {count > 0 ? (
          <>
            <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-1">
              <p className="min-w-0 flex-1 text-sm">
                <span className="font-bold tabular-nums">{count}</span>{" "}
                {count === 1 ? "source" : "sources"} selected
                {hiddenCount > 0 ? (
                  <span className="text-ink-panel-muted">, {hiddenCount} outside this filter</span>
                ) : null}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelected(new Set())}
                className="shrink-0 text-ink-panel-muted hover:bg-white/10 hover:text-ink-panel-foreground"
              >
                Clear
              </Button>
            </div>
            <Button
              ref={opener}
              type="button"
              onClick={() => setDialogOpen(true)}
              className="w-full bg-ink-panel-accent text-ink-panel-accent-foreground hover:bg-ink-panel-accent-hover focus-visible:ring-offset-ink-panel sm:w-auto"
            >
              Start a topic with {count} {count === 1 ? "source" : "sources"}
            </Button>
          </>
        ) : null}
      </div>

      <StartTopicDialog open={dialogOpen} entries={chosen} onClose={closeDialog} />
    </>
  );
}
