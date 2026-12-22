import { displayAnchor } from "@/lib/anchor-label";
import Link from "next/link";
import { CitationChip, type SourceLegend } from "@/components/concepts/citation-chip";
import { RichMarkdown } from "@/components/rich-markdown";
import { KIND_LABEL } from "@/lib/quiz";
import type { CodeLang } from "@/server/highlight";
import type { StudyGuideView } from "@/server/services/study-guides";

const subhead = "mb-3 text-[0.9375rem] font-bold";

function Abilities({ label, items, lang }: { label: string; items: string[]; lang: CodeLang }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-[0.8125rem] font-bold text-primary">{label}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-[0.9375rem] marker:text-locked">
        {items.map((text, i) => (
          <li key={i}>
            <RichMarkdown text={text} lang={lang} inline />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The side card: the overview's opening, the concepts as chips, and a link to the full guide. */
export function StudyGuideSummary({
  guide,
  lang = "text",
  href,
}: {
  guide: StudyGuideView;
  lang?: CodeLang;
  href: string;
}) {
  return (
    <div className="space-y-3">
      <RichMarkdown
        text={guide.overview}
        lang={lang}
        className="line-clamp-5 space-y-2 text-sm leading-relaxed text-foreground/90"
      />
      <ul aria-label="Concepts" className="flex flex-wrap gap-1.5">
        {guide.concepts.map((c) => (
          <li
            key={c.slug}
            className="rounded-full bg-teal-soft px-2.5 py-1 text-xs font-semibold text-teal-ink"
          >
            {c.name}
          </li>
        ))}
      </ul>
      <a href={href} className="inline-block text-sm font-semibold text-primary hover:underline">
        Read the full guide
      </a>
    </div>
  );
}

/** The full guide: overview, abilities, glossary, question kinds, reading. */
export function StudyGuide({
  guide,
  legend,
  lang = "text",
}: {
  guide: StudyGuideView;
  legend: SourceLegend;
  lang?: CodeLang;
}) {
  return (
    <div className="space-y-8">
      <RichMarkdown
        text={guide.overview}
        lang={lang}
        className="max-w-prose space-y-3 text-base leading-relaxed"
      />

      <div>
        <h3 className={subhead}>By the assessment, you can</h3>
        <ol className="space-y-6">
          {guide.concepts.map((concept) => (
            <li key={concept.slug} className="space-y-2">
              <p className="text-[1.0625rem] font-bold tracking-[-0.01em]">{concept.name}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Abilities label="Explain" items={concept.canExplain} lang={lang} />
                <Abilities label="Do" items={concept.canDo} lang={lang} />
              </div>
            </li>
          ))}
        </ol>
      </div>

      {guide.keyTerms.length > 0 ? (
        <div>
          <h3 className={subhead}>Key terms</h3>
          <dl className="divide-y divide-border border-y border-border text-[0.9375rem]">
            {guide.keyTerms.map((term) => (
              <div key={term.term} className="grid gap-1 py-3 sm:grid-cols-[11rem_1fr] sm:gap-4">
                <dt className="leading-snug font-semibold">{term.term}</dt>
                <dd className="space-y-1.5">
                  <RichMarkdown text={term.definition} lang={lang} className="space-y-2" />
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[0.8125rem] text-muted-foreground">
                      {term.conceptName}
                    </span>
                    {term.beyondSource ? (
                      <span
                        title="Not defined in your sources. Added as background."
                        className="rounded-full bg-status-action/10 px-2 py-0.5 text-[0.6875rem] font-semibold text-status-action"
                      >
                        Beyond source
                      </span>
                    ) : null}
                    {term.citations.map((citation) => (
                      <CitationChip key={citation.chunkId} citation={citation} legend={legend} />
                    ))}
                  </p>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      {guide.expect.length > 0 ? (
        <div>
          <h3 className={subhead}>Questions to expect</h3>
          <ul className="space-y-2 text-[0.9375rem]">
            {guide.expect.map((item, i) => (
              <li key={i}>
                <span className="font-semibold">{KIND_LABEL[item.kind]}.</span>{" "}
                <RichMarkdown text={item.description} lang={lang} inline />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {guide.read.length > 0 ? (
        <div>
          <h3 className={subhead}>Read before you practise</h3>
          <ol className="space-y-2 text-[0.9375rem]">
            {guide.read.map((item, i) => (
              <li key={i} className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
                {item.citation ? (
                  <Link
                    href={`/sources/${item.citation.sourceId}#chunk-${item.citation.position}`}
                    className="shrink-0 font-semibold text-primary hover:text-primary-hover hover:underline"
                  >
                    {displayAnchor(item.label)}
                  </Link>
                ) : (
                  <span className="shrink-0 font-semibold text-muted-foreground">
                    {displayAnchor(item.label)}
                  </span>
                )}
                <span className="text-muted-foreground">
                  <RichMarkdown text={item.why} lang={lang} inline />
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
