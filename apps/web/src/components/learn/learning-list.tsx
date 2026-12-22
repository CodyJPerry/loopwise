import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SuggestionCard } from "@/components/learn/add-box";
import { FilterChips } from "@/components/learn/learn-tabs";
import { Meter } from "@/components/coach/meter";
import { StarterPacks } from "@/components/library/starter-packs";
import { Placeholder } from "@/components/page-section";
import { KIND_LABEL } from "@/lib/library-view";
import type { StarterPackSummary } from "@/lib/library-view";
import { displaySubject } from "@/lib/subjects";
import { cn } from "@/lib/utils";
import type {
  BuildingItem,
  BuildingPhase,
  LearnHub,
  LearnItem,
  Suggestion,
} from "@/server/services/learn";

export const LEARN_SHOWS = ["all", "programs", "topics"] as const;
export type LearnShow = (typeof LEARN_SHOWS)[number];

const SHOW_LABEL: Record<LearnShow, string> = {
  all: "All",
  programs: "Programs",
  topics: "Topics",
};

export const showHref = (show: LearnShow) => (show === "all" ? "/learn" : `/learn?show=${show}`);

const LINK = "font-semibold text-primary underline-offset-4 hover:underline";

const TONE_DOT: Record<LearnItem["tone"], string> = {
  busy: "bg-status-busy",
  action: "bg-status-action",
  ready: "bg-status-ready",
  idle: "bg-locked",
};

const PHASE_DOT: Record<BuildingPhase, string> = {
  ingesting: "bg-status-busy motion-safe:animate-pulse",
  generating: "bg-status-busy motion-safe:animate-pulse",
  "needs-attention": "bg-status-action",
  "ready-to-generate": "bg-primary",
};

const PHASE_LABEL: Record<BuildingPhase, string> = {
  ingesting: "Reading",
  generating: "Generating",
  "needs-attention": "Needs attention",
  "ready-to-generate": "Ready to generate",
};

/** A program draft reuses the topic phases; its words differ (a ready draft is reviewed). */
const DRAFT_PHASE_LABEL: Record<BuildingPhase, string> = {
  ingesting: "Drafting",
  generating: "Drafting",
  "needs-attention": "Needs attention",
  "ready-to-generate": "Ready to review",
};

/** A project brief being written or a submission being fetched and reviewed. */
const PROJECT_PHASE_LABEL: Record<BuildingPhase, string> = {
  ingesting: "Fetching",
  generating: "Working",
  "needs-attention": "Needs attention",
  "ready-to-generate": "Ready",
};

const DRAFT_TAG = "Program draft";
const PROJECT_TAG = "Project";

type BuildingKind = NonNullable<BuildingItem["kind"]>;

const KIND_PHASE_LABEL: Record<BuildingKind, Record<BuildingPhase, string>> = {
  topic: PHASE_LABEL,
  draft: DRAFT_PHASE_LABEL,
  project: PROJECT_PHASE_LABEL,
};

/** The tag naming what is being built, unless the detail already says it. */
function buildingTag(item: BuildingItem): string | null {
  const tag = item.kind === "draft" ? DRAFT_TAG : item.kind === "project" ? PROJECT_TAG : null;
  return tag && !item.detail.startsWith(tag) ? tag : null;
}

/** Rows matching the kind filter. */
export function filterItems(items: LearnItem[], show: LearnShow): LearnItem[] {
  // Companions are programs that follow a course, so the Programs filter keeps them.
  if (show === "programs") {
    return items.filter((item) => item.kind === "program" || item.kind === "companion");
  }
  if (show === "topics") return items.filter((item) => item.kind === "topic");
  return items;
}

const pct = (share: number) => Math.round(Math.min(1, Math.max(0, share)) * 100);

function BuildingStrip({ building }: { building: BuildingItem[] }) {
  if (building.length === 0) return null;
  return (
    <section aria-labelledby="building-heading" className="space-y-2.5">
      <h2 id="building-heading" className="text-sm font-semibold text-muted-foreground">
        Being built
      </h2>
      <ul className="space-y-2">
        {building.map((item) => (
          // A topic or a program draft: the href is unique across both.
          <li key={item.href}>
            <Link
              href={item.href}
              className="group flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border-[1.5px] border-dashed border-locked bg-card px-4.5 py-3.5 transition-colors hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span
                aria-hidden
                className={cn("size-2.5 shrink-0 rounded-full", PHASE_DOT[item.phase])}
              />
              <strong className="min-w-0 font-bold group-hover:text-primary-hover">
                {item.title}
              </strong>
              {item.programTitle ? (
                <span className="text-xs text-ink-muted">in {item.programTitle}</span>
              ) : null}
              {/* A running draft's or project's detail is only its stage, so name what is built. */}
              {buildingTag(item) ? (
                <span className="text-xs text-ink-muted">{buildingTag(item)}</span>
              ) : null}
              <span className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
                <span className="sr-only">
                  {KIND_PHASE_LABEL[item.kind ?? "topic"][item.phase]}:{" "}
                </span>
                {item.detail}
                <ArrowRight aria-hidden className="size-4 text-primary" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const KIND_WORD: Record<LearnItem["kind"], string> = {
  program: "Program",
  companion: "Companion",
  topic: "Topic",
};

/** The row's progress line and meter value: lessons watched for a companion, else mastery. */
export function itemProgress(item: LearnItem): { text: string; value: number; label: string } {
  if (item.kind === "companion" && item.watched) {
    const { done, total } = item.watched;
    return {
      text: `${done} of ${total} watched`,
      value: total === 0 ? 0 : done / total,
      label: "lessons watched",
    };
  }
  const isProgram = item.kind === "program";
  const text =
    item.total === 0
      ? "Not started"
      : isProgram
        ? `${item.mastered} of ${item.total} courses done`
        : `${pct(item.share)}% mastered`;
  return { text, value: item.share, label: isProgram ? "courses done" : "mastered" };
}

function ItemRow({ item }: { item: LearnItem }) {
  const progress = itemProgress(item);
  return (
    <li className="relative flex flex-wrap items-center gap-x-6 gap-y-4 rounded-[1.25rem] border border-border bg-card px-5 py-4.5 transition-colors focus-within:border-primary/50 hover:border-primary/40">
      <div className="min-w-0 flex-[1_1_20rem] space-y-1">
        <p className="flex flex-wrap items-center gap-x-2 text-xs font-semibold tracking-[0.04em] text-ink-muted uppercase">
          <span className={item.kind === "companion" ? "text-primary" : undefined}>
            {KIND_WORD[item.kind]}
          </span>
          <span aria-hidden>·</span>
          <span className="tracking-normal normal-case">{item.detail}</span>
        </p>
        <h3 className="text-lg leading-snug font-bold tracking-[-0.01em]">
          {/* The title link covers the row; the next-step link sits above it. */}
          <Link
            href={item.href}
            className="rounded-sm after:absolute after:inset-0 after:rounded-[1.25rem] after:content-[''] hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {item.title}
          </Link>
        </h3>
        {item.nextStep ? (
          <p className="text-sm text-muted-foreground">
            Next:{" "}
            <Link
              href={item.nextStep.href}
              className="relative z-10 font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {item.nextStep.detail ?? item.nextStep.action}
            </Link>
          </p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <span aria-hidden className={cn("size-2 rounded-full", TONE_DOT[item.tone])} />
            {item.status}
          </p>
        )}
      </div>
      <div className="flex flex-[0_1_13rem] flex-col gap-1.5">
        <span className="text-xs text-muted-foreground tabular-nums">{progress.text}</span>
        <Meter
          value={progress.value}
          label={`${item.title} ${progress.label}`}
          valueText={progress.text}
        />
      </div>
      <span
        aria-hidden
        className="hidden items-center gap-1 text-[0.9375rem] font-semibold text-primary sm:inline-flex"
      >
        Open
        <ArrowRight className="size-4" />
      </span>
    </li>
  );
}

function Suggestions({ suggestions }: { suggestions: Suggestion[] }) {
  const cards = suggestions.flatMap((group) =>
    group.entries.map((entry) => ({ entry, subject: group.subject })),
  );
  if (cards.length === 0) return null;
  return (
    <section aria-labelledby="suggestions-heading" className="space-y-3 pt-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="suggestions-heading" className="text-lg font-bold tracking-[-0.01em]">
          Start from your sources
        </h2>
        <Link href="/learn?tab=sources" className={cn(LINK, "text-sm")}>
          All sources
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">
        Approved sources no topic uses yet. Pick one to put it in the box above.
      </p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {cards.map(({ entry, subject }) => (
          <li key={entry.id}>
            <SuggestionCard
              title={entry.title}
              url={entry.url}
              blurb={[
                KIND_LABEL[entry.kind],
                entry.domain,
                subject ? displaySubject(subject) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The Learning tab: what is being built, then programs and standalone topics (course topics sit
 * under their program) with their next step and mastery, then suggestions from the library.
 */
export function LearningList({
  hub,
  show,
  packs,
}: {
  hub: LearnHub;
  show: LearnShow;
  /** Starter packs, offered when there is nothing at all and no suggestion either. */
  packs: StarterPackSummary[] | null;
}) {
  const rows = filterItems(hub.items, show);
  const nothingAtAll = hub.items.length === 0 && hub.building.length === 0;
  const hasSuggestions = hub.suggestions.some((group) => group.entries.length > 0);

  if (nothingAtAll) {
    return (
      <div className="space-y-6">
        <Placeholder>
          Nothing here yet. Add a course, video, file or subject above, and it shows up here with
          its next step.
        </Placeholder>
        {hasSuggestions ? (
          <Suggestions suggestions={hub.suggestions} />
        ) : packs && packs.length > 0 ? (
          <div className="max-w-xl space-y-3">
            <p className="text-sm text-muted-foreground">
              No sources in your library yet. A starter pack proposes trusted ones per subject,
              ready for your review on the{" "}
              <Link href="/learn?tab=sources&status=proposed" className={LINK}>
                Sources tab
              </Link>
              .
            </p>
            <StarterPacks packs={packs} />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <BuildingStrip building={hub.building} />

      <section aria-labelledby="learning-heading" className="space-y-4">
        <h2 id="learning-heading" className="sr-only">
          {SHOW_LABEL[show]}
        </h2>
        <FilterChips
          label="Show"
          active={show}
          chips={LEARN_SHOWS.map((s) => ({
            key: s,
            label: SHOW_LABEL[s],
            href: showHref(s),
            count: hub.counts[s],
          }))}
        />
        {rows.length === 0 ? (
          <Placeholder>
            Nothing here yet.{" "}
            <Link href={showHref("all")} className={LINK}>
              Show all
            </Link>
          </Placeholder>
        ) : (
          <ul className="space-y-3">
            {rows.map((item) => (
              <ItemRow key={`${item.kind}-${item.id}`} item={item} />
            ))}
          </ul>
        )}
      </section>

      <Suggestions suggestions={hub.suggestions} />
    </div>
  );
}
