import Link from "next/link";
import { CitationChip, type SourceLegend } from "@/components/concepts/citation-chip";
import { RichMarkdown } from "@/components/rich-markdown";
import { KIND_LABEL } from "@/lib/quiz";
import type { CodeLang } from "@/server/highlight";
import type { StudyGuideView } from "@/server/services/study-guides";

const subhead = "mb-3 font-mono text-xs tracking-wide text-muted-foreground uppercase";

function Abilities({ label, items, lang }: { label: string; items: string[]; lang: CodeLang }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="font-mono text-[0.68rem] tracking-wide text-margin uppercase">{label}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 marker:text-muted-foreground">
        {items.map((text, i) => (
          <li key={i}>
            <RichMarkdown text={text} lang={lang} inline />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The guide reads like a page of notes: overview, abilities, glossary, question kinds, reading. */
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
    <div className="space-y-10">
      <RichMarkdown
        text={guide.overview}
        lang={lang}
        className="max-w-prose space-y-3 text-lg leading-relaxed"
      />

      <div>
        <h3 className={subhead}>By the assessment, you can</h3>
        <ol className="space-y-6">
          {guide.concepts.map((concept) => (
            <li key={concept.slug} className="space-y-2">
              <p className="font-display text-xl tracking-[-0.01em]">{concept.name}</p>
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
          <dl className="divide-y divide-border border-y border-border">
            {guide.keyTerms.map((term) => (
              <div key={term.term} className="grid gap-1 py-3 sm:grid-cols-[11rem_1fr] sm:gap-4">
                <dt className="font-display text-lg leading-snug">{term.term}</dt>
                <dd className="space-y-1.5">
                  <RichMarkdown text={term.definition} lang={lang} className="space-y-2" />
                  <p className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-sm text-muted-foreground italic">
                      {term.conceptName}
                    </span>
                    {term.beyondSource ? (
                      <span
                        title="Not defined in your sources. Added as background."
                        className="rounded-full border border-status-action/40 px-2 py-px font-mono text-[0.65rem] tracking-wide text-status-action uppercase"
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
          <ul className="space-y-2">
            {guide.expect.map((item, i) => (
              <li key={i}>
                <span className="font-display italic">{KIND_LABEL[item.kind]}.</span>{" "}
                <RichMarkdown text={item.description} lang={lang} inline />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {guide.read.length > 0 ? (
        <div>
          <h3 className={subhead}>Read before you practise</h3>
          <ol className="space-y-2">
            {guide.read.map((item, i) => (
              <li key={i} className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
                {item.citation ? (
                  <Link
                    href={`/sources/${item.citation.sourceId}#chunk-${item.citation.position}`}
                    className="shrink-0 font-mono text-sm text-margin underline decoration-margin/50 underline-offset-4 hover:decoration-2"
                  >
                    {item.label}
                  </Link>
                ) : (
                  <span className="shrink-0 font-mono text-sm text-muted-foreground">
                    {item.label}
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
