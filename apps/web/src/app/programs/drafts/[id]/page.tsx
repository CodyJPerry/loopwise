import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { DraftReview } from "@/components/programs/draft-review";
import { DraftAutoRefresh, DraftFailed, DraftRunning } from "@/components/programs/draft-progress";
import { PROGRAM_DEPTH_COPY } from "@/lib/program-view";
import { isActiveDraftStatus } from "@/lib/program-draft";
import { displaySubject } from "@/lib/subjects";
import { getDraft, type DraftView } from "@/server/services/program-drafts";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

const isNotFound = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "not_found";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadDraft(id: string): Promise<DraftView> {
  if (!UUID.test(id)) notFound();
  try {
    return await getDraft(id);
  } catch (error) {
    if (isNotFound(error)) notFound();
    throw error;
  }
}

/**
 * One program draft: progress while Claude drafts it (the page refreshes itself), the failure
 * with Try again, or the editable review with Create program. An accepted draft goes to its
 * program.
 */
export default async function DraftPage({ params }: { params: Params }) {
  const { id } = await params;
  const view = await loadDraft(id);
  if (view.status === "accepted" && view.acceptedProgramId) {
    redirect(`/programs/${view.acceptedProgramId}`);
  }

  const subject = displaySubject(view.subject);
  const depth = PROGRAM_DEPTH_COPY[view.depth].label;
  const running = isActiveDraftStatus(view.status);
  const redrafting = view.redrafts.some((r) => r.status === "running");
  const manualHref = `/programs/new?${new URLSearchParams({
    subject: view.subject,
    depth: view.depth,
    mode: "manual",
  }).toString()}`;

  const heading =
    view.status === "ready"
      ? "Review your draft"
      : view.status === "failed"
        ? "Draft did not finish"
        : view.status === "discarded"
          ? "Draft discarded"
          : view.status === "accepted"
            ? "Draft used"
            : `Drafting ${subject}`;

  return (
    <div className="space-y-8">
      <DraftAutoRefresh active={running || redrafting} />
      <header className="reveal space-y-2">
        <Link
          href="/learn?show=programs"
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4" />
          Learn
        </Link>
        <p className="font-mono text-xs tracking-wide text-teal-ink">
          Program draft · {subject} · {depth}
        </p>
        <h1
          className={
            view.status === "ready"
              ? "sr-only"
              : "text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] sm:text-[3.25rem]"
          }
        >
          {heading}
        </h1>
      </header>

      <div className="reveal" style={{ "--i": 1 } as React.CSSProperties}>
        {running ? (
          <DraftRunning
            status={view.status}
            stageLabel={view.stageLabel}
            createdAt={view.createdAt.toISOString()}
            researchEnabled={view.researchEnabled}
            intake={view.intake}
          />
        ) : view.status === "failed" ? (
          <DraftFailed draftId={view.id} error={view.error} manualHref={manualHref} />
        ) : view.status === "ready" && view.draft ? (
          <DraftReview view={{ ...toReviewView(view), draft: view.draft }} />
        ) : (
          <div className="max-w-[40rem] space-y-4">
            <p className="text-[1.0625rem] text-muted-foreground">
              {view.status === "discarded"
                ? "This draft was discarded. Nothing was created from it."
                : "This draft became a program, which has since been deleted."}
            </p>
            <div className="flex flex-wrap gap-4">
              <Link
                href={`/programs/new?${new URLSearchParams({ subject: view.subject, depth: view.depth }).toString()}`}
                className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
              >
                Draft {subject} again
              </Link>
              <Link
                href="/learn?show=programs"
                className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
              >
                Back to Learn
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Drops the dates, which the review does not use, before the view crosses to the client. */
function toReviewView({ createdAt: _c, updatedAt: _u, draft: _d, ...rest }: DraftView) {
  return rest;
}
