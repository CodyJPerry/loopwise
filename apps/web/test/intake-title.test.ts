// The provisional-title follow-up in the ingest pipeline: a topic the Learn add box named from a
// link or file takes the title found in its only source, and any other topic keeps its title.
// Real Postgres, a local HTTP server for the page, a stubbed job queue; nothing leaves the machine.
// Skipped when Postgres is down.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

import { classifyIntake, provisionalTitle } from "@/lib/intake";
import { db, pool } from "@/server/db/client";
import { learningTopics, sources } from "@/server/db/schema";
import { ingestSource } from "@/server/ingest/pipeline";
import {
  startTopicFromLink,
  startTopicFromPaste,
  startTopicFromUpload,
} from "@/server/services/intake";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[intake-title.test] Postgres is not reachable; skipping integration tests.");
}

const run = crypto.randomUUID().slice(0, 8);
const tag = `BE-${run}`;
const ARTICLE_TITLE = "Understanding Closures | Example Docs";
const OPTIONS = { fetch: { allowPrivateNetwork: true } };

describe.skipIf(!dbUp)("provisional topic title", () => {
  let server: Server;
  let base: string;
  let storageDir: string;
  const topicIds: string[] = [];

  beforeAll(async () => {
    storageDir = await mkdtemp(path.join(tmpdir(), "loopwise-title-storage-"));
    process.env.LOOPWISE_STORAGE_DIR = storageDir;
    const article = readFileSync(path.join(import.meta.dirname, "fixtures", "article.html"));
    server = createServer((req, res) => {
      if (req.url?.startsWith("/article")) {
        res.writeHead(200, { "content-type": "text/html" }).end(article);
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
    for (const id of topicIds) await db.delete(learningTopics).where(eq(learningTopics.id, id));
    await db.delete(learningTopics).where(like(learningTopics.title, `%${run}%`));
    await rm(storageDir, { recursive: true, force: true });
    await pool.end();
  });

  const titleOf = async (topicId: string) =>
    (await db.select().from(learningTopics).where(eq(learningTopics.id, topicId)))[0]!.title;

  async function startFromArticle(path: string, title?: string) {
    const started = await startTopicFromLink({
      url: `${base}/${path}`,
      ...(title ? { title } : {}),
      depth: "learn",
    });
    topicIds.push(started.topicId);
    return started;
  }

  it("renames a topic whose title is still the provisional one", async () => {
    const started = await startFromArticle("article");
    expect(await titleOf(started.topicId)).toBe(
      provisionalTitle(classifyIntake(`${base}/article`)),
    );

    const result = await ingestSource(started.sourceId!, OPTIONS);
    expect(result).toMatchObject({ status: "ready" });
    expect(await titleOf(started.topicId)).toBe(ARTICLE_TITLE);
  });

  it("leaves a title the owner chose alone", async () => {
    const started = await startFromArticle("article?edited", `${tag} my own title`);
    await ingestSource(started.sourceId!, OPTIONS);
    expect(await titleOf(started.topicId)).toBe(`${tag} my own title`);
  });

  it("leaves a title the owner edited after starting alone", async () => {
    const started = await startFromArticle("article?renamed");
    await db
      .update(learningTopics)
      .set({ title: `${tag} renamed later` })
      .where(eq(learningTopics.id, started.topicId));
    await ingestSource(started.sourceId!, OPTIONS);
    expect(await titleOf(started.topicId)).toBe(`${tag} renamed later`);
  });

  it("leaves the title alone when the topic has two sources", async () => {
    const started = await startFromArticle("article?two");
    const provisional = await titleOf(started.topicId);
    await db.insert(sources).values({
      topicId: started.topicId,
      type: "text",
      origin: "paste",
      title: "Second source",
      content: "Another source on the same topic.",
    });
    await ingestSource(started.sourceId!, OPTIONS);
    expect(await titleOf(started.topicId)).toBe(provisional);
  });

  it("renames a topic started from an HTML upload using the page title", async () => {
    const html = `<html><head><title>${tag} Real Page Title</title></head><body><h1>Real</h1><p>${"Some body text. ".repeat(20)}</p></body></html>`;
    const started = await startTopicFromUpload({
      upload: { filename: "saved page.html", mimeType: "text/html", bytes: Buffer.from(html) },
      depth: "learn",
    });
    topicIds.push(started.topicId);
    expect(await titleOf(started.topicId)).toBe("saved page");
    await ingestSource(started.sourceId!);
    expect(await titleOf(started.topicId)).toBe(`${tag} Real Page Title`);
  });

  it("keeps a pasted topic's title, which already is the source's title", async () => {
    const started = await startTopicFromPaste({
      text: `${tag} pasted notes\n\nBody of the notes goes here.`,
      depth: "learn",
    });
    topicIds.push(started.topicId);
    await ingestSource(started.sourceId!);
    expect(await titleOf(started.topicId)).toBe(`${tag} pasted notes`);
  });
});
