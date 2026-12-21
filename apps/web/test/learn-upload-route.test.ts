// POST /api/learn/upload: success and every error shape. Real Postgres, stubbed job queue and
// cache revalidation, files in a temp storage dir. Skipped when Postgres is down.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, like } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { POST } from "@/app/api/learn/upload/route";
import { db, pool } from "@/server/db/client";
import { learningTopics, sources } from "@/server/db/schema";
import { MAX_REQUEST_BYTES } from "@/server/upload-guard";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[learn-upload-route.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const tag = `BE-${run}`;
const URL_ = "http://127.0.0.1:3737/api/learn/upload";

async function post(form: FormData, headers: Record<string, string> = {}) {
  // Serialize the multipart body ourselves so Content-Length is declared, like a browser does.
  const encoded = new Request(URL_, { method: "POST", body: form });
  const body = Buffer.from(await encoded.arrayBuffer());
  const request = new NextRequest(URL_, {
    method: "POST",
    body,
    headers: {
      "content-type": encoded.headers.get("content-type") ?? "",
      "content-length": String(body.length),
      ...headers,
    },
  });
  const response = await POST(request);
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

const file = (name: string, content: BlobPart, type = "") => new File([content], name, { type });

describe.skipIf(!dbUp)("POST /api/learn/upload", () => {
  let storageDir: string;

  beforeAll(async () => {
    storageDir = await mkdtemp(path.join(tmpdir(), "loopwise-upload-route-"));
    process.env.LOOPWISE_STORAGE_DIR = storageDir;
  });

  beforeEach(() => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await db.delete(learningTopics).where(like(learningTopics.title, `%${run}%`));
    await rm(storageDir, { recursive: true, force: true });
    await pool.end();
  });

  it("creates a topic named after the file and answers 201 with where to go", async () => {
    const form = new FormData();
    form.set("file", file(`${tag} notes.md`, "# Notes\n\nBody.\n", "text/markdown"));
    form.set("depth", "master");
    const { status, json } = await post(form);

    expect(status).toBe(201);
    const topicId = json.topic_id as string;
    expect(json.href).toBe(`/topics/${topicId}`);
    const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
    expect(topic).toMatchObject({ title: `${tag} notes`, depth: "master" });
    const [source] = await db.select().from(sources).where(eq(sources.topicId, topicId));
    expect(source).toMatchObject({ id: json.source_id, origin: "upload", status: "pending" });
    expect(enqueueMock).toHaveBeenCalledTimes(1);
  });

  it("defaults the depth to learn and honours an optional title", async () => {
    const form = new FormData();
    form.set("file", file("plain.txt", "Some text.\n", "text/plain"));
    form.set("title", `${tag} custom`);
    const { status, json } = await post(form);
    expect(status).toBe(201);
    const [topic] = await db
      .select()
      .from(learningTopics)
      .where(eq(learningTopics.id, json.topic_id as string));
    expect(topic).toMatchObject({ title: `${tag} custom`, depth: "learn" });
  });

  it("answers 400 when there is no file or the body is not multipart", async () => {
    const empty = await post(new FormData());
    expect(empty).toEqual({ status: 400, json: { error: "Choose a file to upload." } });

    const request = new NextRequest(URL_, {
      method: "POST",
      body: "not multipart",
      headers: { "content-type": "text/plain", "content-length": "13" },
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Send the file as multipart form data." });
  });

  it("answers 400 for a bad depth without creating a topic", async () => {
    const form = new FormData();
    form.set("file", file(`${tag} depth.md`, "x", "text/markdown"));
    form.set("depth", "expert");
    const { status, json } = await post(form);
    expect(status).toBe(400);
    expect(json.error).toMatch(/depth/);
    const rows = await db
      .select()
      .from(learningTopics)
      .where(eq(learningTopics.title, `${tag} depth`));
    expect(rows).toHaveLength(0);
  });

  it("answers 400 for an unsupported, mismatched or empty file and leaves no topic", async () => {
    const title = `${tag} rejected`;
    const cases: [File, RegExp][] = [
      [file("a.exe", "x"), /not supported/],
      [file("a.pdf", "not a pdf", "application/pdf"), /not a valid PDF/],
      [file("a.md", "", "text/markdown"), /empty/],
      [file("a.md", "x", "image/png"), /does not match/],
    ];
    for (const [f, message] of cases) {
      const form = new FormData();
      form.set("file", f);
      form.set("title", title);
      const { status, json } = await post(form);
      expect(status).toBe(400);
      expect(json.error).toMatch(message);
    }
    expect(await db.select().from(learningTopics).where(eq(learningTopics.title, title))).toEqual(
      [],
    );
  });

  it("answers 411 without a Content-Length and 413 when it is too large", async () => {
    const noLength = await POST(
      new NextRequest(URL_, { method: "POST", headers: { "content-type": "multipart/form-data" } }),
    );
    expect(noLength.status).toBe(411);
    expect(await noLength.json()).toEqual({ error: "Content-Length is required for uploads." });

    const tooLarge = await POST(
      new NextRequest(URL_, {
        method: "POST",
        headers: {
          "content-type": "multipart/form-data",
          "content-length": String(MAX_REQUEST_BYTES + 1),
        },
      }),
    );
    expect(tooLarge.status).toBe(413);
    expect((await tooLarge.json()).error).toMatch(/larger than/);
  });

  it("answers 503 and leaves no topic when the queue is down", async () => {
    enqueueMock.mockRejectedValueOnce(new Error("queue down"));
    const form = new FormData();
    form.set("file", file(`${tag} offline.md`, "# Hi\n", "text/markdown"));
    form.set("title", `${tag} offline`);
    const { status, json } = await post(form);
    expect(status).toBe(503);
    expect(typeof json.error).toBe("string");
    expect(
      await db
        .select()
        .from(learningTopics)
        .where(eq(learningTopics.title, `${tag} offline`)),
    ).toEqual([]);
  });
});
