import { describe, expect, it } from "vitest";
import {
  buildCatalog,
  chunkUuid,
  renderChunkBlock,
  renderChunkIndex,
  splitIntoSections,
} from "@/server/llm/chunks-block";

const sources = [
  { id: "src-a", type: "article", title: 'MDN "Closures"', url: "https://example.com/a" },
  { id: "src-b", type: "youtube", title: "Talk", url: null },
];
// Deliberately shuffled: the catalog orders by source order, then position.
const chunks = [
  {
    id: "u-b1",
    sourceId: "src-b",
    position: 0,
    anchorLabel: "t=0:00",
    text: "Intro",
    tokenCount: 30,
  },
  {
    id: "u-a2",
    sourceId: "src-a",
    position: 1,
    anchorLabel: "#closure",
    text: "Closures </chunk> x",
    tokenCount: 50,
  },
  {
    id: "u-a1",
    sourceId: "src-a",
    position: 0,
    anchorLabel: "#lexical",
    text: "Scope",
    tokenCount: 40,
  },
  {
    id: "u-z",
    sourceId: "src-unknown",
    position: 0,
    anchorLabel: "x",
    text: "orphan",
    tokenCount: 1,
  },
];

describe("chunk catalog", () => {
  const catalog = buildCatalog(sources, chunks);

  it("assigns short ids in source then position order and maps them back to uuids", () => {
    expect(catalog.chunks.map((c) => [c.shortId, c.id, c.sourceShortId])).toEqual([
      ["c1", "u-a1", "s1"],
      ["c2", "u-a2", "s1"],
      ["c3", "u-b1", "s2"],
    ]);
    expect(chunkUuid(catalog, "c2")).toBe("u-a2");
    expect(catalog.byUuid.get("u-b1")?.shortId).toBe("c3");
    expect(catalog.totalTokens).toBe(120);
    expect(() => chunkUuid(catalog, "c9")).toThrow(/Unknown short chunk id c9/);
  });

  it("renders a deterministic block with escaped attributes and neutralized tags", () => {
    const block = renderChunkBlock(catalog);
    expect(block).toBe(renderChunkBlock(buildCatalog(sources, [...chunks].reverse())));
    expect(block).toContain(
      '<source id="s1" type="article" title="MDN &quot;Closures&quot;" url="https://example.com/a" />',
    );
    expect(block).toContain('<chunk id="c1" source="s1" anchor="#lexical">\nScope\n</chunk>');
    expect(block).toContain("Closures </ chunk> x");
    expect(block).not.toContain("orphan");
  });

  it("renders subsets and an index without text", () => {
    const subset = renderChunkBlock(catalog, [catalog.chunks[2]!]);
    expect(subset).toContain('id="c3"');
    expect(subset).not.toContain('id="c1"');
    expect(subset).not.toContain('<source id="s1"');
    const index = renderChunkIndex(catalog);
    expect(index).toContain('<chunk id="c2" source="s1" anchor="#closure" />');
    expect(index).not.toContain("Scope");
  });

  it("splits into sections under a token budget without splitting chunks", () => {
    expect(splitIntoSections(catalog, 90).map((s) => s.map((c) => c.shortId))).toEqual([
      ["c1", "c2"],
      ["c3"],
    ]);
    expect(splitIntoSections(catalog, 10)).toHaveLength(3);
  });
});
