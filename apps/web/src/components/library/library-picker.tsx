"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { BookMarked, X } from "lucide-react";
import { FormMessage } from "@/components/form-message";
import { KindTag, SubjectChips } from "@/components/library/subject-chips";
import { Button } from "@/components/ui/button";
import { IDLE, type ActionState } from "@/lib/action-state";
import { addLibrarySourcesToTopicAction } from "@/server/actions/library";
import type { LibraryEntry } from "@/server/services/library";

function Group({
  title,
  entries,
  chosen,
  onToggle,
}: {
  title: string;
  entries: LibraryEntry[];
  chosen: Set<string>;
  onToggle: (id: string) => void;
}) {
  const id = useId();
  if (entries.length === 0) return null;
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-bold">{title}</legend>
      <ul className="space-y-2">
        {entries.map((e) => (
          <li key={e.id}>
            <label
              htmlFor={`${id}-${e.id}`}
              className="flex cursor-pointer gap-3 rounded-xl border border-border bg-card p-3.5 transition-colors hover:border-primary/40 has-checked:border-primary has-checked:bg-teal-soft/60 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
            >
              <input
                id={`${id}-${e.id}`}
                type="checkbox"
                checked={chosen.has(e.id)}
                onChange={() => onToggle(e.id)}
                className="mt-0.5 size-5 shrink-0 accent-primary"
              />
              <span className="min-w-0 flex-1 space-y-1.5">
                <span className="block leading-snug font-semibold">{e.title}</span>
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                  <span className="truncate">{e.domain}</span>
                  <span aria-hidden>·</span>
                  <KindTag kind={e.kind} />
                </span>
                <SubjectChips subjects={e.subjects} />
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/**
 * "Add from library" on a topic's Sources card: approved library entries not yet on the topic,
 * subject matches first. The chosen ones become ordinary topic sources and are read like any link.
 * A native modal dialog: focus moves in on open and back to the button on close.
 */
export function LibraryPicker({
  topicId,
  suggested,
  other,
}: {
  topicId: string;
  suggested: LibraryEntry[];
  other: LibraryEntry[];
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [state, setState] = useState<ActionState>(IDLE);
  const [pending, startTransition] = useTransition();
  const headingId = useId();
  const available = suggested.length + other.length;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog
        .querySelector<HTMLElement>('input[type="checkbox"], a, button[type="submit"]')
        ?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function close() {
    setOpen(false);
    openerRef.current?.focus();
  }

  function toggle(id: string) {
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function add() {
    const ids = [...chosen];
    startTransition(async () => {
      const result = await addLibrarySourcesToTopicAction(topicId, ids);
      setState(result);
      if (result.status === "success") {
        setChosen(new Set());
        close();
      }
    });
  }

  return (
    <div className="space-y-2">
      <Button
        ref={openerRef}
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setState(IDLE);
          setOpen(true);
        }}
      >
        <BookMarked aria-hidden />
        Add from library
      </Button>
      {!open && state.status === "success" ? <FormMessage state={state} /> : null}

      <dialog
        ref={dialogRef}
        aria-labelledby={headingId}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="m-auto max-h-[min(44rem,calc(100dvh-2rem))] w-[min(34rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-background p-0 text-foreground shadow-[0_24px_60px_-20px_rgb(23_32_30/0.45)] backdrop:bg-scrim backdrop:backdrop-blur-[2px]"
      >
        {open ? (
          <div className="flex max-h-[inherit] flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-border bg-card px-5 py-4 sm:px-6">
              <div>
                <h2 id={headingId} className="text-lg font-extrabold tracking-[-0.02em]">
                  Add from library
                </h2>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  Approved sources not on this topic yet. Each is read like any link.
                </p>
              </div>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                onClick={close}
                aria-label="Close"
              >
                <X aria-hidden />
              </Button>
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
              {available === 0 ? (
                <p className="rounded-xl border-[1.5px] border-dashed border-locked px-4 py-4 text-sm text-muted-foreground">
                  Nothing left to add: every approved source is already here, or the library is
                  empty.{" "}
                  <Link
                    href="/learn?tab=sources"
                    className="font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    Open Sources in Learn
                  </Link>
                </p>
              ) : (
                <>
                  <Group
                    title="Suggested for this topic"
                    entries={suggested}
                    chosen={chosen}
                    onToggle={toggle}
                  />
                  <Group
                    title={suggested.length > 0 ? "Other approved sources" : "Approved sources"}
                    entries={other}
                    chosen={chosen}
                    onToggle={toggle}
                  />
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-border bg-card px-5 py-4 sm:px-6">
              <Button type="button" onClick={add} disabled={pending || chosen.size === 0}>
                {pending
                  ? "Adding..."
                  : chosen.size === 0
                    ? "Choose sources to add"
                    : `Add ${chosen.size} ${chosen.size === 1 ? "source" : "sources"}`}
              </Button>
              <Button type="button" variant="ghost" onClick={close}>
                Cancel
              </Button>
              {state.status === "error" ? (
                <FormMessage state={state} className="basis-full" />
              ) : null}
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}
