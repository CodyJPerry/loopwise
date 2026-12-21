import Link from "next/link";
import { AddSourceForm } from "@/components/library/add-source-form";
import { LibraryBrowser } from "@/components/library/library-browser";
import { ReviewList } from "@/components/library/review-list";
import { StarterPacks } from "@/components/library/starter-packs";
import { SubjectFilter, libraryHref } from "@/components/library/subject-filter";
import { FilterChips } from "@/components/learn/learn-tabs";
import { RejectedList } from "@/components/learn/rejected-list";
import { Placeholder, SectionError } from "@/components/page-section";
import type { StarterPackSummary, SubjectCount } from "@/lib/library-view";
import { displaySubject } from "@/lib/subjects";
import type { LibraryEntry } from "@/server/services/library";

export const SOURCE_STATUSES = ["approved", "proposed", "rejected"] as const;
export type SourcesStatus = (typeof SOURCE_STATUSES)[number];

const STATUS_LABEL: Record<SourcesStatus, string> = {
  approved: "Approved",
  proposed: "To review",
  rejected: "Rejected",
};

export const statusHref = (status: SourcesStatus) =>
  status === "approved" ? "/learn?tab=sources" : `/learn?tab=sources&status=${status}`;

const LINK = "font-semibold text-primary underline-offset-4 hover:underline";

/** Every read the tab needs. A null means that read failed and shows its own section error. */
export type SourcesTabData = {
  /** Approved entries under the current subject and search. */
  entries: LibraryEntry[] | null;
  /** Every approved entry, for the totals and the selection. */
  allApproved: LibraryEntry[] | null;
  subjects: SubjectCount[] | null;
  proposed: LibraryEntry[] | null;
  rejected: LibraryEntry[] | null;
  packs: StarterPackSummary[] | null;
};

function ApprovedView({
  data,
  subject,
  query,
}: {
  data: SourcesTabData;
  subject: string | null;
  query: string;
}) {
  const { entries, allApproved, subjects } = data;
  const empty = allApproved !== null && allApproved.length === 0;
  const filtered = subject !== null || query !== "";
  return (
    <>
      {subjects && allApproved && !empty ? (
        <SubjectFilter
          subjects={subjects}
          active={subject}
          query={query}
          total={allApproved.length}
        />
      ) : null}

      {entries === null ? (
        <SectionError what="library" />
      ) : empty ? (
        <Placeholder>
          Nothing approved yet. Add a source you trust, or{" "}
          <a href="#starter-packs" className={LINK}>
            import a starter pack
          </a>{" "}
          and approve the ones you want.
        </Placeholder>
      ) : (
        <>
          {filtered && entries.length > 0 ? (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {entries.length} of {allApproved?.length ?? entries.length} sources
            </p>
          ) : null}
          {/* Always mounted, so a selection survives a filter with no matches. */}
          <LibraryBrowser
            entries={entries}
            approved={allApproved ?? entries}
            empty={
              <Placeholder>
                Nothing matches
                {subject ? ` the subject "${displaySubject(subject)}"` : ""}
                {query ? ` "${query}"` : ""}.{" "}
                <Link href={libraryHref(null, "")} className={LINK}>
                  Show everything
                </Link>
              </Placeholder>
            }
          />
        </>
      )}
    </>
  );
}

/**
 * Everything the Library page did: approved sources with subject and search, the review list,
 * rejected ones, adding a source and starter packs. The status filter is URL state.
 */
export function SourcesTab({
  status,
  subject,
  query,
  data,
}: {
  status: SourcesStatus;
  subject: string | null;
  query: string;
  data: SourcesTabData;
}) {
  const counts: Record<SourcesStatus, number | undefined> = {
    approved: data.allApproved?.length,
    proposed: data.proposed?.length,
    rejected: data.rejected?.length,
  };

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-12">
      <section aria-labelledby="sources-heading" className="min-w-0 space-y-5">
        <div className="space-y-4">
          <h2 id="sources-heading" className="sr-only">
            {STATUS_LABEL[status]} sources
          </h2>
          <p className="max-w-[40rem] text-[0.9375rem] text-muted-foreground">
            Sources you trust. New topics and programs look here first, and only approved ones are
            offered.
          </p>
          <FilterChips
            label="Source status"
            active={status}
            chips={SOURCE_STATUSES.map((s) => ({
              key: s,
              label: STATUS_LABEL[s],
              href: statusHref(s),
              count: counts[s],
            }))}
          />
        </div>

        {status === "approved" ? (
          <ApprovedView data={data} subject={subject} query={query} />
        ) : status === "proposed" ? (
          data.proposed === null ? (
            <SectionError what="review list" />
          ) : data.proposed.length === 0 ? (
            <Placeholder>
              Nothing waiting for review. Imported starter packs land here first.{" "}
              <Link href={statusHref("approved")} className={LINK}>
                See approved sources
              </Link>
            </Placeholder>
          ) : (
            <ReviewList entries={data.proposed} />
          )
        ) : data.rejected === null ? (
          <SectionError what="rejected sources" />
        ) : data.rejected.length === 0 ? (
          <Placeholder>Nothing rejected. Rejected sources are never suggested again.</Placeholder>
        ) : (
          <RejectedList entries={data.rejected} />
        )}
      </section>

      <aside aria-label="Add sources" className="flex flex-col gap-5">
        <AddSourceForm />
        {data.packs === null ? (
          <SectionError what="starter packs" />
        ) : (
          <StarterPacks packs={data.packs} />
        )}
      </aside>
    </div>
  );
}
