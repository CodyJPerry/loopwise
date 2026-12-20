import { CitationChip, type SourceLegend } from "@/components/concepts/citation-chip";
import { RichMarkdown } from "@/components/rich-markdown";
import { plural } from "@/lib/format";
import type { CodeLang } from "@/server/highlight";
import type { ConceptMapView } from "@/server/services/generation";

const MAX_DIFFICULTY = 5;

function Difficulty({ level }: { level: number }) {
  return (
    <span
      role="img"
      aria-label={`Difficulty ${level} of ${MAX_DIFFICULTY}`}
      title={`Difficulty ${level} of ${MAX_DIFFICULTY}`}
      className="inline-flex shrink-0 items-end gap-0.5"
    >
      {Array.from({ length: MAX_DIFFICULTY }, (_, i) => (
        <span
          key={i}
          className={`w-[3px] rounded-[1px] ${i < level ? "bg-primary" : "bg-border"}`}
          style={{ height: `${6 + i * 2}px` }}
        />
      ))}
    </span>
  );
}

export function ConceptMap({
  map,
  legend,
  lang = "text",
}: {
  map: ConceptMapView;
  legend: SourceLegend;
  lang?: CodeLang;
}) {
  const nameBySlug = new Map(map.concepts.map((c) => [c.slug, c.name]));

  return (
    <ol className="space-y-3">
      {map.concepts.map((concept, index) => (
        <li
          key={concept.id}
          id={`concept-${concept.slug}`}
          className="scroll-mt-24 rounded-xl border border-border bg-card px-5 py-4 transition-shadow data-target:border-primary data-target:shadow-[0_0_0_3px_var(--teal-soft)]"
        >
          <div className="flex items-baseline gap-3">
            <span
              aria-hidden
              className="shrink-0 text-[0.8125rem] font-bold text-ink-muted tabular-nums"
            >
              {index + 1}
            </span>
            <h3 className="text-[1.0625rem] leading-snug font-bold tracking-[-0.01em]">
              {concept.name}
            </h3>
            {concept.beyondSource ? (
              <span
                title="Not covered by your sources. Added as background you will likely need."
                className="shrink-0 rounded-full bg-status-action/10 px-2 py-0.5 text-[0.6875rem] font-semibold text-status-action"
              >
                Beyond source
              </span>
            ) : null}
            <span aria-hidden className="min-w-4 flex-1" />
            <Difficulty level={concept.difficulty} />
          </div>
          <RichMarkdown text={concept.summary} lang={lang} className="mt-1 max-w-prose space-y-3" />

          {concept.prerequisites.length > 0 ? (
            <p className="mt-1.5 text-sm text-muted-foreground">
              <span>Builds on </span>
              {concept.prerequisites.map((slug, i) => (
                <span key={slug}>
                  {i > 0 ? ", " : null}
                  <a
                    href={`#concept-${slug}`}
                    className="font-semibold text-primary hover:text-primary-hover hover:underline"
                  >
                    {nameBySlug.get(slug) ?? slug}
                  </a>
                </span>
              ))}
            </p>
          ) : null}

          {concept.citations.length > 0 ? (
            <p className="mt-2 flex flex-wrap gap-1.5" aria-label="Cited passages">
              {concept.citations.map((citation) => (
                <CitationChip key={citation.chunkId} citation={citation} legend={legend} />
              ))}
            </p>
          ) : null}

          {concept.misconceptions.length > 0 ? (
            <details className="group mt-2">
              <summary className="cursor-pointer list-none text-sm font-semibold text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                <span
                  aria-hidden
                  className="mr-1.5 inline-block transition-transform group-open:rotate-90"
                >
                  ›
                </span>
                {plural(concept.misconceptions.length, "common misconception")}
              </summary>
              <ul className="mt-2 space-y-3 border-l-2 border-teal-soft pl-4">
                {concept.misconceptions.map((m, i) => (
                  <li key={i} className="text-[0.95rem]">
                    <RichMarkdown
                      text={m.statement}
                      lang={lang}
                      className="space-y-2 text-muted-foreground line-through decoration-ink-muted/60"
                    />
                    <div className="mt-0.5">
                      <RichMarkdown text={m.correction} lang={lang} inline />
                      {m.citation ? (
                        <span className="ml-2 inline-block align-middle">
                          <CitationChip citation={m.citation} legend={legend} />
                        </span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
