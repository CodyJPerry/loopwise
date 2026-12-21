"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { reviewLibrarySourceAction } from "@/server/actions/library";
import type { DraftSourceView } from "@/server/services/program-drafts";

type Status = DraftSourceView["status"];

const STATUS_WORD: Record<Status, string> = {
  approved: "Approved",
  proposed: "Needs your review",
  rejected: "Rejected",
};

const STATUS_PILL: Record<Status, string> = {
  approved: "bg-teal-soft text-teal-ink",
  proposed: "bg-status-busy/15 text-foreground",
  rejected: "bg-muted text-muted-foreground",
};

function SourceTitle({ source }: { source: DraftSourceView }) {
  return (
    <span className="min-w-0">
      <a
        href={source.url}
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex items-start gap-1 text-sm font-semibold break-words underline-offset-4 hover:underline"
      >
        {source.title}
        <ExternalLink aria-hidden className="mt-0.5 size-3.5 shrink-0 text-ink-muted" />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
      <span className="block font-mono text-xs text-ink-muted">
        {source.domain} · {source.kind}
      </span>
    </span>
  );
}

/**
 * One course's sources on the draft review page. Library entries the course plans are ticked (a
 * tick is a draft edit, saved with Save edits). Research finds are proposed library entries: the
 * owner approves or rejects each one here, at once, through the library's own review action. Only
 * approved entries reach a topic when the course starts.
 */
export function DraftSources({
  courseNumber,
  libraryIds,
  researchUrls,
  byId,
  byUrl,
  available,
  disabled,
  onLibraryChange,
}: {
  courseNumber: number;
  libraryIds: string[];
  researchUrls: string[];
  byId: ReadonlyMap<string, DraftSourceView>;
  byUrl: ReadonlyMap<string, DraftSourceView>;
  available: DraftSourceView[];
  disabled: boolean;
  onLibraryChange: (ids: string[]) => void;
}) {
  const router = useRouter();
  const [reviewing, startReview] = useTransition();
  const [decided, setDecided] = useState<Record<string, Status>>({});
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);

  // An unticked planned entry stays in the list (unticked), so a slip is one click to undo.
  const [listed] = useState(() => libraryIds);
  const shownIds = [...new Set([...listed, ...libraryIds])];
  const planned = shownIds.flatMap((id) => {
    const source = byId.get(id);
    return source ? [source] : [];
  });
  const research = researchUrls.flatMap((url) => {
    const source = byUrl.get(url);
    return source ? [source] : [];
  });
  const more = available.filter((s) => !shownIds.includes(s.id));
  const statusOf = (s: DraftSourceView): Status => decided[s.id] ?? s.status;

  function toggle(id: string) {
    onLibraryChange(
      libraryIds.includes(id) ? libraryIds.filter((x) => x !== id) : [...libraryIds, id],
    );
  }

  function review(source: DraftSourceView, decision: "approve" | "reject") {
    setReviewError(null);
    startReview(async () => {
      const result = await reviewLibrarySourceAction(source.id, decision);
      if (result.status === "error") {
        setReviewError(result.message);
        return;
      }
      setDecided((prev) => ({
        ...prev,
        [source.id]: decision === "approve" ? "approved" : "rejected",
      }));
      router.refresh();
    });
  }

  const count = libraryIds.length + research.length;
  const headingId = `draft-course-${courseNumber}-sources`;

  return (
    <div className="space-y-3" aria-labelledby={headingId} role="group">
      <h4 id={headingId} className="text-[0.8125rem] font-bold">
        Sources{" "}
        <span className="font-normal text-ink-muted">({count === 0 ? "none yet" : count})</span>
      </h4>

      {planned.length > 0 ? (
        <ul className="space-y-1.5">
          {planned.map((source) => (
            <li key={source.id} className="flex items-start gap-3 rounded-lg bg-muted/50 p-2.5">
              <input
                type="checkbox"
                checked={libraryIds.includes(source.id)}
                disabled={disabled}
                onChange={() => toggle(source.id)}
                aria-label={`Use ${source.title} in course ${courseNumber}`}
                className="mt-0.5 size-5 shrink-0 accent-primary"
              />
              <SourceTitle source={source} />
              {source.status === "approved" ? null : (
                <span
                  className={cn(
                    "ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold",
                    STATUS_PILL[source.status],
                  )}
                >
                  {STATUS_WORD[source.status]}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {research.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            Found by research. Approve a source to add it to your library; it is used when this
            course starts.
          </p>
          <ul className="space-y-1.5">
            {research.map((source) => {
              const status = statusOf(source);
              return (
                <li
                  key={source.id}
                  className={cn(
                    "flex flex-col gap-2 rounded-lg border border-border p-2.5 sm:flex-row sm:items-center",
                    status === "rejected" && "opacity-70",
                  )}
                >
                  <SourceTitle source={source} />
                  <div className="flex shrink-0 items-center gap-2 sm:ml-auto">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-semibold",
                        STATUS_PILL[status],
                      )}
                    >
                      {STATUS_WORD[status]}
                    </span>
                    {status === "approved" ? null : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={reviewing}
                        onClick={() => review(source, "approve")}
                        aria-label={`Approve ${source.title}`}
                        className="min-h-11 sm:min-h-9"
                      >
                        Approve
                      </Button>
                    )}
                    {status === "proposed" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={reviewing}
                        onClick={() => review(source, "reject")}
                        aria-label={`Reject ${source.title}`}
                        className="min-h-11 sm:min-h-9"
                      >
                        Reject
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {reviewError ? (
        <p role="alert" className="text-sm text-destructive">
          {reviewError}
        </p>
      ) : null}

      {more.length > 0 ? (
        <div>
          <button
            type="button"
            aria-expanded={showMore}
            onClick={() => setShowMore((v) => !v)}
            disabled={disabled}
            className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline-offset-4 hover:underline disabled:opacity-50"
          >
            {showMore ? "Hide your library" : `Add from your library (${more.length})`}
          </button>
          {showMore ? (
            <ul className="mt-1 space-y-1.5">
              {more.map((source) => (
                <li key={source.id} className="flex items-start gap-3 rounded-lg p-2.5">
                  <input
                    type="checkbox"
                    checked={false}
                    disabled={disabled}
                    onChange={() => toggle(source.id)}
                    aria-label={`Use ${source.title} in course ${courseNumber}`}
                    className="mt-0.5 size-5 shrink-0 accent-primary"
                  />
                  <SourceTitle source={source} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
