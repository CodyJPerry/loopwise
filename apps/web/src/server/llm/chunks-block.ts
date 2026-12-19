// Formats a topic's chunks for the model with short ids (s1, c12) and keeps the map back to
// database uuids. Short ids save tokens and make citation checks trivial: the model may only
// cite ids that appear in the block, and every id it cites translates back to one chunk row.
//
// Determinism matters: the rendered block is part of the system prompt, and the CLI only reuses
// its prompt cache when that prompt is byte-identical across calls. Same rows in, same text out.

export type CatalogSourceInput = {
  id: string;
  type: string;
  title: string | null;
  url: string | null;
};

export type CatalogChunkInput = {
  id: string;
  sourceId: string;
  position: number;
  anchorLabel: string;
  text: string;
  tokenCount: number;
};

export type CatalogSource = CatalogSourceInput & { shortId: string };

export type CatalogChunk = CatalogChunkInput & { shortId: string; sourceShortId: string };

export type ChunkCatalog = {
  sources: CatalogSource[];
  chunks: CatalogChunk[];
  byShortId: ReadonlyMap<string, CatalogChunk>;
  byUuid: ReadonlyMap<string, CatalogChunk>;
  totalTokens: number;
};

/**
 * Assigns s1..sN in the given source order and c1..cN across all chunks, sorted by source order
 * then chunk position. Callers pass sources in a stable order (created_at, id).
 */
export function buildCatalog(
  sources: readonly CatalogSourceInput[],
  chunks: readonly CatalogChunkInput[],
): ChunkCatalog {
  const catalogSources = sources.map((s, i) => ({ ...s, shortId: `s${i + 1}` }));
  const sourceIndex = new Map(catalogSources.map((s, i) => [s.id, i]));
  const sorted = chunks
    .filter((c) => sourceIndex.has(c.sourceId))
    .toSorted(
      (a, b) =>
        sourceIndex.get(a.sourceId)! - sourceIndex.get(b.sourceId)! || a.position - b.position,
    );
  const catalogChunks = sorted.map((c, i) => ({
    ...c,
    shortId: `c${i + 1}`,
    sourceShortId: catalogSources[sourceIndex.get(c.sourceId)!]!.shortId,
  }));
  return {
    sources: catalogSources,
    chunks: catalogChunks,
    byShortId: new Map(catalogChunks.map((c) => [c.shortId, c])),
    byUuid: new Map(catalogChunks.map((c) => [c.id, c])),
    totalTokens: catalogChunks.reduce((sum, c) => sum + c.tokenCount, 0),
  };
}

const escapeAttr = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll(/\s+/g, " ")
    .trim();

/** Source text may contain "</chunk>"; neutralize it so a chunk cannot close early. */
const escapeChunkText = (text: string) => text.replaceAll(/<(\/?)(chunk|source)/gi, "<$1 $2");

function renderSources(sources: readonly CatalogSource[]): string {
  const lines = sources.map((s) => {
    const attrs = [`id="${s.shortId}"`, `type="${escapeAttr(s.type)}"`];
    if (s.title) attrs.push(`title="${escapeAttr(s.title)}"`);
    if (s.url) attrs.push(`url="${escapeAttr(s.url)}"`);
    return `<source ${attrs.join(" ")} />`;
  });
  return `<sources>\n${lines.join("\n")}\n</sources>`;
}

const chunkAttrs = (c: CatalogChunk) =>
  `id="${c.shortId}" source="${c.sourceShortId}" anchor="${escapeAttr(c.anchorLabel)}"`;

/**
 * Full block: sources list, then every chunk (or the given subset, kept in catalog order) as
 * `<chunk id="c12" source="s1" anchor="t=12:40">text</chunk>`.
 */
export function renderChunkBlock(catalog: ChunkCatalog, subset?: readonly CatalogChunk[]): string {
  const include = subset ? new Set(subset.map((c) => c.shortId)) : null;
  const chunks = catalog.chunks.filter((c) => !include || include.has(c.shortId));
  const sourceIds = new Set(chunks.map((c) => c.sourceShortId));
  const body = chunks
    .map((c) => `<chunk ${chunkAttrs(c)}>\n${escapeChunkText(c.text.trim())}\n</chunk>`)
    .join("\n");
  return `${renderSources(catalog.sources.filter((s) => sourceIds.has(s.shortId)))}\n<chunks>\n${body}\n</chunks>`;
}

/** Ids and anchors only, no text: lets a merge pass cite correctly without the full source. */
export function renderChunkIndex(catalog: ChunkCatalog): string {
  const body = catalog.chunks.map((c) => `<chunk ${chunkAttrs(c)} />`).join("\n");
  return `${renderSources(catalog.sources)}\n<chunks>\n${body}\n</chunks>`;
}

/**
 * Splits the catalog into consecutive sections of at most `maxTokens` estimated tokens each,
 * never splitting a chunk. Used for the first pass over long sources.
 */
export function splitIntoSections(catalog: ChunkCatalog, maxTokens: number): CatalogChunk[][] {
  const sections: CatalogChunk[][] = [];
  let current: CatalogChunk[] = [];
  let tokens = 0;
  for (const chunk of catalog.chunks) {
    if (current.length > 0 && tokens + chunk.tokenCount > maxTokens) {
      sections.push(current);
      current = [];
      tokens = 0;
    }
    current.push(chunk);
    tokens += chunk.tokenCount;
  }
  if (current.length > 0) sections.push(current);
  return sections;
}

/** Short id -> chunk uuid. Throws on an unknown id (validation should have caught it first). */
export function chunkUuid(catalog: ChunkCatalog, shortId: string): string {
  const chunk = catalog.byShortId.get(shortId);
  if (!chunk) throw new Error(`Unknown short chunk id ${shortId}`);
  return chunk.id;
}
