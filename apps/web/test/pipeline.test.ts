// Integration tests: real Postgres, real extractors, a local HTTP server for the network.
// Nothing under the pipeline is mocked. Skipped (with a reason) when Postgres is unreachable.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { validate } from "contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import { learningTopics, sourceChunks, sources } from "@/server/db/schema";
import { ingestSource } from "@/server/ingest/pipeline";
import { uploadDir } from "@/server/storage";
import { addUploadSource } from "@/server/services/sources";

const fixture = (name: string) => path.join(import.meta.dirname, "fixtures", name);

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[pipeline.test] Postgres is not reachable; skipping integration tests.");
}

describe.skipIf(!dbUp)("ingest pipeline", () => {
  let topicId: string;
  let server: Server;
  let base: string;
  let storageDir: string;
  const sourceIds: string[] = [];

  beforeAll(async () => {
    storageDir = await mkdtemp(path.join(tmpdir(), "loopwise-test-storage-"));
    process.env.LOOPWISE_STORAGE_DIR = storageDir;
    const [topic] = await db
      .insert(learningTopics)
      .values({ title: "pipeline test (auto-deleted)", depth: "learn" })
      .returning();
    topicId = topic!.id;

    server = createServer((req, res) => {
      if (req.url === "/article") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(readFileSync(fixture("article.html")));
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await db.delete(learningTopics).where(eq(learningTopics.id, topicId));
    await rm(storageDir, { recursive: true, force: true });
    await pool.end();
  });

  async function makeSource(values: Partial<typeof sources.$inferInsert>) {
    const [row] = await db
      .insert(sources)
      .values({ topicId, type: "text", origin: "paste", ...values })
      .returning();
    sourceIds.push(row!.id);
    return row!;
  }

  async function chunksOf(sourceId: string) {
    return db
      .select()
      .from(sourceChunks)
      .where(eq(sourceChunks.sourceId, sourceId))
      .orderBy(sourceChunks.position);
  }

  it("reads a URL into heading chunks that validate against the chunk schema", async () => {
    const source = await makeSource({ type: "article", origin: "url", url: `${base}/article` });
    const result = await ingestSource(source.id, { fetch: { allowPrivateNetwork: true } });
    expect(result).toMatchObject({ status: "ready" });

    const chunks = await chunksOf(source.id);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => c.anchorKind === "heading" || c.anchorKind === "paragraph")).toBe(
      true,
    );
    // The article is small, so its sections merge into one chunk that keeps every heading.
    expect(chunks.map((c) => c.text).join("\n")).toContain("## Lexical scoping");
    for (const chunk of chunks) {
      const check = validate("chunk", {
        id: chunk.id,
        source_id: chunk.sourceId,
        position: chunk.position,
        anchor: { kind: chunk.anchorKind, label: chunk.anchorLabel, value: chunk.anchorValue },
        text: chunk.text,
        token_count: chunk.tokenCount,
      });
      expect(check.ok, JSON.stringify(check)).toBe(true);
    }

    const [row] = await db.select().from(sources).where(eq(sources.id, source.id));
    expect(row).toMatchObject({ status: "ready", error: null });
    expect(row!.title).toMatch(/Understanding Closures/);
    expect(row!.ingestedAt).not.toBeNull();
    expect(row!.meta.headingIds).toContain("lexical-scoping");
  });

  it("blocks private addresses by default and records a readable failure", async () => {
    const source = await makeSource({ type: "article", origin: "url", url: `${base}/article` });
    const result = await ingestSource(source.id);
    expect(result).toMatchObject({ status: "failed" });
    const [row] = await db.select().from(sources).where(eq(sources.id, source.id));
    expect(row!.status).toBe("failed");
    expect(row!.error).toMatch(/private or local network/);
    expect(await chunksOf(source.id)).toHaveLength(0);
  });

  it("ingests pasted markdown with paragraph and heading anchors", async () => {
    const source = await makeSource({
      title: "Notes",
      content: "Opening thoughts.\n\n# Part one\n\nBody one.\n\n# Part two\n\nBody two.",
    });
    expect(await ingestSource(source.id)).toMatchObject({ status: "ready" });
    const chunks = await chunksOf(source.id);
    expect(chunks[0]!.anchorKind).toBe("paragraph");
    expect(chunks[0]!.anchorLabel).toBe("¶ 1");
  });

  it("ingests plain pasted text by paragraph", async () => {
    const source = await makeSource({ title: "Plain", content: "First para.\n\nSecond para." });
    expect(await ingestSource(source.id)).toMatchObject({ status: "ready" });
    expect((await chunksOf(source.id)).every((c) => c.anchorKind === "paragraph")).toBe(true);
  });

  it("re-ingesting replaces chunks instead of duplicating them", async () => {
    const source = await makeSource({ title: "Again", content: "One.\n\nTwo." });
    await ingestSource(source.id);
    const first = (await chunksOf(source.id)).length;
    await ingestSource(source.id);
    expect(await chunksOf(source.id)).toHaveLength(first);
  });

  it("fails a source with no readable text", async () => {
    const source = await makeSource({ title: "Empty", content: "   \n\n  " });
    expect(await ingestSource(source.id)).toMatchObject({ status: "failed" });
  });

  it("reads an uploaded PDF into page chunks", async () => {
    const source = await makeSource({
      type: "pdf",
      origin: "upload",
      title: "sample",
      meta: { uploadKind: "pdf", storedName: "upload.pdf" },
    });
    mkdirSync(uploadDir(source.id), { recursive: true });
    copyFileSync(fixture("sample.pdf"), path.join(uploadDir(source.id), "upload.pdf"));

    const result = await ingestSource(source.id);
    expect(result).toMatchObject({ status: "ready" });
    const chunks = await chunksOf(source.id);
    expect(chunks.every((c) => c.anchorKind === "page")).toBe(true);
    expect(chunks[0]!.anchorLabel).toMatch(/^pp?\. 1/);
  });

  it("reads an extension article capture without fetching", async () => {
    const html = readFileSync(fixture("article.html"), "utf8");
    const source = await makeSource({
      type: "capture",
      origin: "extension",
      url: "https://docs.example.com/closures",
      title: "Closures (captured)",
      content: html,
      meta: { captureMode: "article", captureInput: "html", captureText: "fallback" },
    });
    expect(await ingestSource(source.id)).toMatchObject({ status: "ready" });
    const chunks = await chunksOf(source.id);
    expect(chunks.map((c) => c.text).join("\n")).toContain("## Practical closures");
  });

  it("reads an extension selection capture as text", async () => {
    const source = await makeSource({
      type: "capture",
      origin: "extension",
      url: "https://example.com/a",
      title: "Selection",
      content: "Line one of the selection.\nLine two of the selection.",
      meta: { captureMode: "selection", captureInput: "text" },
    });
    expect(await ingestSource(source.id)).toMatchObject({ status: "ready" });
    expect((await chunksOf(source.id)).length).toBeGreaterThan(0);
  });

  it("turns a pasted timed transcript into time anchors", async () => {
    const lines = Array.from(
      { length: 12 },
      (_, i) =>
        `${Math.floor(i / 6)}:${String((i % 6) * 10).padStart(2, "0")} spoken line number ${i}`,
    );
    const source = await makeSource({
      type: "youtube",
      origin: "url",
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      title: "Talk",
      status: "needs_transcript",
      content: lines.join("\n"),
      meta: { manualTranscript: true },
    });
    expect(await ingestSource(source.id)).toMatchObject({ status: "ready" });
    const chunks = await chunksOf(source.id);
    expect(chunks[0]).toMatchObject({
      anchorKind: "time",
      anchorLabel: "t=0:00",
      anchorValue: "0",
    });
  });

  it("rejects bad uploads before anything is stored", async () => {
    const upload = (filename: string, mimeType: string, bytes: Buffer) =>
      addUploadSource(topicId, { filename, mimeType, bytes });

    await expect(upload("evil.exe", "application/octet-stream", Buffer.from("MZ"))).rejects.toThrow(
      /not supported/,
    );
    await expect(upload("a.pdf", "text/html", Buffer.from("%PDF-1.4"))).rejects.toThrow(
      /does not match/,
    );
    await expect(upload("a.pdf", "application/pdf", Buffer.from("not a pdf"))).rejects.toThrow(
      /not a valid PDF/,
    );
    await expect(upload("a.txt", "text/plain", Buffer.alloc(0))).rejects.toThrow(/empty/);
    await expect(upload("a.txt", "text/plain", Buffer.from([65, 0, 66]))).rejects.toThrow(/binary/);
    await expect(
      upload("a.txt", "text/plain", Buffer.alloc(25 * 1024 * 1024 + 1, 97)),
    ).rejects.toThrow(/larger than 25 MB/);
    const rows = await db.select().from(sources).where(eq(sources.topicId, topicId));
    expect(rows.every((r) => r.origin !== "upload" || sourceIds.includes(r.id))).toBe(true);
  });
});
