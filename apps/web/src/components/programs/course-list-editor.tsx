"use client";

import { useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Lock, Plus, X } from "lucide-react";
import { FieldError } from "@/components/form-message";
import { FIELD, TEXTAREA } from "@/components/programs/program-fields";
import { Button } from "@/components/ui/button";
import { GOAL_MAX_LENGTH, MAX_COURSES, TITLE_MAX_LENGTH } from "@/lib/program-view";
import { cn } from "@/lib/utils";

export type EditableCourse = { id?: string; title: string; goal: string };
type Row = EditableCourse & { key: string; showGoal: boolean };

// Keys for rows without an id: deterministic for the first render (server and client agree),
// then counted up per editor for rows added later.
const toRow = (c: EditableCourse, fallbackKey: string): Row => ({
  ...c,
  key: c.id ?? fallbackKey,
  showGoal: c.goal.trim() !== "",
});

/**
 * An ordered list of course titles: add, remove, move up and down, each with an optional goal.
 * Started courses (`fixed`) are listed first and cannot be changed, because started courses are
 * always a prefix of the list. Submits `courseId[]` (empty for new rows), `courseTitle[]` and
 * `courseGoal[]` for the editable rows, in order.
 */
export function CourseListEditor({
  initial,
  fixed = [],
  minRows = 1,
  error,
}: {
  initial: EditableCourse[];
  fixed?: { position: number; title: string; status: string }[];
  /** Fewest editable rows; 0 when started courses already satisfy "at least one course". */
  minRows?: number;
  error?: string;
}) {
  const id = useId();
  const [rows, setRows] = useState<Row[]>(() =>
    (initial.length > 0 || minRows === 0 ? initial : [{ title: "", goal: "" }]).map((c, i) =>
      toRow(c, `initial-${i}`),
    ),
  );
  const [announcement, setAnnouncement] = useState("");
  const listRef = useRef<HTMLOListElement>(null);
  const added = useRef(0);
  const addRef = useRef<HTMLButtonElement>(null);
  const offset = fixed.length;
  const capacity = MAX_COURSES - offset;

  const focusTitle = (index: number) =>
    requestAnimationFrame(() => {
      const inputs = listRef.current?.querySelectorAll<HTMLInputElement>(
        'input[name="courseTitle"]',
      );
      const target = inputs?.[index];
      if (target) target.focus();
      else addRef.current?.focus();
    });

  const update = (key: string, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  function move(index: number, by: -1 | 1) {
    const to = index + by;
    if (to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [row] = next.splice(index, 1);
    if (!row) return;
    next.splice(to, 0, row);
    setRows(next);
    setAnnouncement(
      `${row.title.trim() || "Untitled course"} moved to course ${offset + to + 1} of ${offset + next.length}.`,
    );
  }

  function remove(index: number) {
    const row = rows[index];
    if (!row) return;
    setRows(rows.filter((_, i) => i !== index));
    setAnnouncement(`${row.title.trim() || "Untitled course"} removed.`);
    focusTitle(Math.min(index, rows.length - 2));
  }

  function add() {
    setRows([...rows, toRow({ title: "", goal: "" }, `added-${added.current++}`)]);
    setAnnouncement(`Course ${offset + rows.length + 1} added.`);
    focusTitle(rows.length);
  }

  return (
    <fieldset className="space-y-3" aria-describedby={error ? `${id}-error` : undefined}>
      <legend className="mb-1.5 text-sm font-semibold">
        Courses{" "}
        <span className="font-normal text-muted-foreground">
          in order, 1 to {MAX_COURSES}. Each opens when the one before it is completed.
        </span>
      </legend>

      <ol ref={listRef} className="space-y-2">
        {fixed.map((c) => (
          <li
            key={`fixed-${c.position}`}
            className="flex items-center gap-3 rounded-xl bg-muted px-3.5 py-3"
          >
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-card text-sm font-bold text-ink-muted tabular-nums"
            >
              {c.position}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{c.title}</span>
              <span className="flex items-center gap-1 text-xs text-ink-muted">
                <Lock aria-hidden className="size-3" />
                {c.status}, can&apos;t be changed
              </span>
            </span>
          </li>
        ))}

        {rows.map((row, index) => {
          const n = offset + index + 1;
          const name = row.title.trim() || `course ${n}`;
          return (
            <li
              key={row.key}
              className="rounded-xl border border-border bg-card p-3 shadow-[0_1px_2px_rgb(23_32_30/0.04)]"
            >
              <input type="hidden" name="courseId" value={row.id ?? ""} />
              <div className="flex items-center gap-2 sm:gap-3">
                <span
                  aria-hidden
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-teal-soft text-sm font-bold text-primary tabular-nums"
                >
                  {n}
                </span>
                <label htmlFor={`${id}-t-${row.key}`} className="sr-only">
                  Course {n} title
                </label>
                <input
                  id={`${id}-t-${row.key}`}
                  name="courseTitle"
                  required
                  maxLength={TITLE_MAX_LENGTH}
                  value={row.title}
                  onChange={(e) => update(row.key, { title: e.target.value })}
                  autoComplete="off"
                  placeholder={n === 1 ? "Foundations" : `Course ${n}`}
                  className={cn(FIELD, "min-w-0 flex-1 font-semibold")}
                />
                <div className="flex shrink-0 items-center">
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => move(index, -1)}
                    disabled={index === 0}
                    aria-label={`Move ${name} up`}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => move(index, 1)}
                    disabled={index === rows.length - 1}
                    aria-label={`Move ${name} down`}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => remove(index)}
                    disabled={rows.length <= minRows}
                    aria-label={`Remove ${name}`}
                  >
                    <X aria-hidden />
                  </Button>
                </div>
              </div>
              {row.showGoal ? (
                <div className="mt-2 pl-10 sm:pl-11">
                  <label htmlFor={`${id}-g-${row.key}`} className="sr-only">
                    Course {n} goal (optional)
                  </label>
                  <textarea
                    id={`${id}-g-${row.key}`}
                    name="courseGoal"
                    rows={2}
                    maxLength={GOAL_MAX_LENGTH}
                    value={row.goal}
                    onChange={(e) => update(row.key, { goal: e.target.value })}
                    placeholder="Goal for this course (optional)"
                    className={cn(TEXTAREA, "text-sm")}
                  />
                </div>
              ) : (
                <>
                  <input type="hidden" name="courseGoal" value="" />
                  <button
                    type="button"
                    onClick={() => {
                      update(row.key, { showGoal: true });
                      requestAnimationFrame(() =>
                        document.getElementById(`${id}-g-${row.key}`)?.focus(),
                      );
                    }}
                    className="mt-1.5 ml-10 rounded text-xs font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:ml-11"
                  >
                    Add a goal
                    <span className="sr-only"> for {name}</span>
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ol>

      {rows.length === 0 ? (
        <p className="rounded-xl border-[1.5px] border-dashed border-locked px-4 py-3 text-sm text-muted-foreground">
          No courses after the started ones. Add one to plan what comes next.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          ref={addRef}
          type="button"
          variant="outline"
          onClick={add}
          disabled={rows.length >= capacity}
        >
          <Plus aria-hidden />
          Add a course
        </Button>
        <span className="text-xs text-ink-muted">
          {offset + rows.length} of {MAX_COURSES}
        </span>
      </div>
      <FieldError id={`${id}-error`} message={error} />
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </fieldset>
  );
}
