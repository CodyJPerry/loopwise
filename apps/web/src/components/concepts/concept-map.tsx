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
          className={`w-[3px] rounded-[1px] ${i < level ? "bg-foreground/70" : "bg-foreground/15"}`}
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
    <ol className="space-y-7">
      {map.concepts.map((concept, index) => (
        <li key={concept.id} id={`concept-${concept.slug}`} className="relative scroll-mt-24">
          <span className="marginalia top-1.5" aria-hidden>
            {index + 1}
          </span>
          <div className="flex items-baseline gap-3">
            <h3 className="font-display text-xl leading-snug tracking-[-0.01em]">{concept.name}</h3>
            {concept.beyondSource ? (
              <span
                title="Not covered by your sources. Added as background you will likely need."
                className="shrink-0 rounded-full border border-status-action/40 px-2 py-px font-mono text-[0.65rem] tracking-wide text-status-action uppercase"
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
              <span className="italic">Builds on </span>
              {concept.prerequisites.map((slug, i) => (
                <span key={slug}>
                  {i > 0 ? ", " : null}
                  <a
                    href={`#concept-${slug}`}
                    className="underline decoration-border underline-offset-2 hover:decoration-foreground"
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
              <summary className="cursor-pointer list-none text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                <span
                  aria-hidden
                  className="mr-1.5 inline-block transition-transform group-open:rotate-90"
                >
                  ›
                </span>
                {plural(concept.misconceptions.length, "common misconception")}
              </summary>
              <ul className="mt-2 space-y-3 border-l border-margin/40 pl-4">
                {concept.misconceptions.map((m, i) => (
                  <li key={i} className="text-[0.95rem]">
                    <RichMarkdown
                      text={m.statement}
                      lang={lang}
                      className="space-y-2 text-muted-foreground line-through decoration-margin/50"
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
