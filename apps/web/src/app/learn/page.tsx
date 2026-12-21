import type { Metadata } from "next";
import { AddBox } from "@/components/learn/add-box";
import {
  LEARN_TABS,
  LearnTabs,
  panelId,
  tabId,
  type LearnTab,
} from "@/components/learn/learn-tabs";
import { LEARN_SHOWS, LearningList, type LearnShow } from "@/components/learn/learning-list";
import {
  SOURCE_STATUSES,
  SourcesTab,
  type SourcesStatus,
  type SourcesTabData,
} from "@/components/learn/sources-tab";
import { SectionError } from "@/components/page-section";
import { settled } from "@/lib/settled";
import { getLearnHub } from "@/server/services/learn";
import { listLibrary, listStarterPacks, listSubjects } from "@/server/services/library";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Learn" };

type Param = string | string[] | undefined;
type SearchParams = Promise<{
  tab?: Param;
  show?: Param;
  subject?: Param;
  q?: Param;
  status?: Param;
}>;

const QUERY_MAX = 200;

const one = (v: Param): string => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/** The value if it is one of `allowed`, else the first (the default). */
function pick<T extends string>(value: Param, allowed: readonly [T, ...T[]]): T {
  const raw = one(value);
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : allowed[0];
}

async function loadSources(
  status: SourcesStatus,
  subject: string | null,
  query: string,
): Promise<SourcesTabData> {
  const [entries, allApproved, subjects, proposed, rejected, packs] = await Promise.all([
    status === "approved"
      ? settled(
          listLibrary({ subject: subject ?? undefined, query: query || undefined }),
          "library",
        )
      : Promise.resolve([]),
    settled(listLibrary(), "library total"),
    settled(listSubjects(), "library subjects"),
    settled(listLibrary({ status: "proposed" }), "library review"),
    settled(listLibrary({ status: "rejected" }), "library rejected"),
    settled(listStarterPacks(), "starter packs"),
  ]);
  return { entries, allApproved, subjects, proposed, rejected, packs };
}

export default async function LearnPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const tab: LearnTab = pick(params.tab, LEARN_TABS);
  const show: LearnShow = pick(params.show, LEARN_SHOWS);
  const status: SourcesStatus = pick(params.status, SOURCE_STATUSES);
  const subject = one(params.subject) || null;
  const query = one(params.q).slice(0, QUERY_MAX);

  // Only the open tab's reads run. The review count on the Sources tab is cheap and useful from
  // either tab, so it is always read.
  const [hub, sources, proposed] = await Promise.all([
    tab === "learning" ? settled(getLearnHub(), "learn hub") : Promise.resolve(null),
    tab === "sources" ? loadSources(status, subject, query) : Promise.resolve(null),
    tab === "learning"
      ? settled(listLibrary({ status: "proposed" }), "library review")
      : Promise.resolve(null),
  ]);
  const reviewCount = (sources?.proposed ?? proposed)?.length ?? 0;
  const empty = hub !== null && hub.items.length === 0 && hub.building.length === 0;
  const packs =
    empty && !hub.suggestions.some((group) => group.entries.length > 0)
      ? await settled(listStarterPacks(), "starter packs")
      : null;

  return (
    <div className="space-y-8">
      <header className="reveal space-y-2">
        <h1 className="text-[2.5rem] leading-[1.05] font-extrabold tracking-[-0.035em] sm:text-[3.25rem]">
          Learn
        </h1>
        <p className="max-w-[40rem] text-[1.0625rem] text-muted-foreground">
          Everything you are learning, and the sources it comes from. Add something and Loopwise
          sets it up; nothing is generated until you press Generate.
        </p>
      </header>

      <AddBox autoFocus={empty} />

      <div className="space-y-6">
        <LearnTabs active={tab} counts={{ sources: reviewCount }} />
        <div
          role="tabpanel"
          id={panelId(tab)}
          aria-labelledby={tabId(tab)}
          className="reveal"
          style={{ "--i": 2 } as React.CSSProperties}
        >
          {tab === "learning" ? (
            hub === null ? (
              <SectionError what="learning list" />
            ) : (
              <LearningList hub={hub} show={show} packs={packs} />
            )
          ) : sources ? (
            <SourcesTab status={status} subject={subject} query={query} data={sources} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
