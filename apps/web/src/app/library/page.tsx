import Link from "next/link";
import { AddSourceForm } from "@/components/library/add-source-form";
import { LibraryBrowser } from "@/components/library/library-browser";
import { ReviewList } from "@/components/library/review-list";
import { StarterPacks } from "@/components/library/starter-packs";
import { SubjectFilter } from "@/components/library/subject-filter";
import { Placeholder, SectionError } from "@/components/page-section";
import { settled } from "@/lib/settled";
import { displaySubject } from "@/lib/subjects";
import { listLibrary, listStarterPacks, listSubjects } from "@/server/services/library";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ subject?: string | string[]; q?: string | string[] }>;

const one = (v: string | string[] | undefined): string =>
  (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

export default async function LibraryPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const subject = one(params.subject) || null;
  const query = one(params.q).slice(0, 200);

  const [entries, allApproved, subjects, proposed, packs] = await Promise.all([
    settled(listLibrary({ subject: subject ?? undefined, query: query || undefined }), "library"),
    settled(listLibrary(), "library total"),
    settled(listSubjects(), "library subjects"),
    settled(listLibrary({ status: "proposed" }), "library review"),
    settled(listStarterPacks(), "starter packs"),
  ]);
  const filtered = subject !== null || query !== "";
  const empty = allApproved !== null && allApproved.length === 0;

  return (
    <div className="space-y-10">
      <header className="reveal space-y-2">
        <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] sm:text-[3.25rem]">
          Library
        </h1>
        <p className="max-w-[40rem] text-[1.0625rem] text-muted-foreground">
          Sources you trust. New topics and programs look here first.
        </p>
      </header>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-12">
        <section aria-labelledby="approved-heading" className="min-w-0 space-y-5">
          <h2 id="approved-heading" className="sr-only">
            Approved sources
          </h2>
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
              Nothing in your library yet. Add a source you trust, or{" "}
              <a
                href="#starter-packs"
                className="font-semibold text-primary underline-offset-4 hover:underline"
              >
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
                    <Link
                      href="/library"
                      className="font-semibold text-primary underline-offset-4 hover:underline"
                    >
                      Show everything
                    </Link>
                  </Placeholder>
                }
              />
            </>
          )}
        </section>

        <aside aria-label="Add and review" className="flex flex-col gap-5">
          <AddSourceForm />
          {proposed === null ? (
            <SectionError what="review list" />
          ) : (
            <ReviewList entries={proposed} />
          )}
          {packs === null ? <SectionError what="starter packs" /> : <StarterPacks packs={packs} />}
        </aside>
      </div>
    </div>
  );
}
