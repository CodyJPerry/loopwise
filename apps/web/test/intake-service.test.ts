// The Learn add box's services against real Postgres. The job queue is stubbed (no worker, no
// fetching) and nothing calls a model. Fixtures carry a per-run tag in their titles and hosts, so
// the shared development database is never read for assertions; everything created is deleted.
// Skipped when Postgres is down.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, like } from "drizzle-orm";
import { ZodError } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));

import { PLAYLIST_NOTICE } from "@/lib/intake";
import { db, pool } from "@/server/db/client";
import { learningTopics, sources } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import {
  startTopicFromLink,
  startTopicFromPaste,
  startTopicFromSubject,
  startTopicFromUpload,
} from "@/server/services/intake";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[intake-service.test] Postgres is not reachable; skipping integration tests.");
}

const run = crypto.randomUUID().slice(0, 8);
const host = `be-${run}.example.com`;
const tag = `BE-${run}`;
const url = (page: string) => `https://${host}/${page}`;

async function topicsTitled(title: string) {
  return db.select().from(learningTopics).where(eq(learningTopics.title, title));
}

async function sourcesOf(topicId: string) {
  return db.select().from(sources).where(eq(sources.topicId, topicId));
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to be refused");
}

describe.skipIf(!dbUp)("intake services", () => {
  let storageDir: string;

  beforeAll(async () => {
    storageDir = await mkdtemp(path.join(tmpdir(), "loopwise-intake-storage-"));
    process.env.LOOPWISE_STORAGE_DIR = storageDir;
  });

  beforeEach(() => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await db.delete(learningTopics).where(like(learningTopics.title, `%${run}%`));
    await db.delete(learningTopics).where(like(learningTopics.title, `${host}%`));
    await rm(storageDir, { recursive: true, force: true });
    await pool.end();
  });

  describe("startTopicFromLink", () => {
    it("makes a topic with the provisional title and one queued web source", async () => {
      const started = await startTopicFromLink({
        url: url("blog/closures-explained"),
        depth: "learn",
      });
      const [topic] = await topicsTitled(`${host}: closures explained`);
      expect(topic?.id).toBe(started.topicId);
      expect(topic?.depth).toBe("learn");
      const rows = await sourcesOf(started.topicId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: started.sourceId,
        type: "article",
        origin: "url",
        url: url("blog/closures-explained"),
        status: "pending",
      });
      expect(enqueueMock).toHaveBeenCalledTimes(1);
    });

    it("stores a YouTube link as a canonical video source", async () => {
      const started = await startTopicFromLink({
        url: "https://youtu.be/dQw4w9WgXcQ?si=abc",
        title: `${tag} video`,
        depth: "skim",
      });
      const [row] = await sourcesOf(started.topicId);
      expect(row).toMatchObject({
        type: "youtube",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      });
      expect((await topicsTitled(`${tag} video`))[0]?.id).toBe(started.topicId);
    });

    it("lets the owner's title win and treats a PDF link and a course outline as one source", async () => {
      const pdf = await startTopicFromLink({
        url: url("files/book.pdf"),
        title: `  ${tag} pdf  `,
        depth: "master",
      });
      const outline = await startTopicFromLink({ url: url("course/intro"), depth: "learn" });
      expect((await topicsTitled(`${tag} pdf`))[0]?.id).toBe(pdf.topicId);
      expect(await sourcesOf(outline.topicId)).toHaveLength(1);
    });

    it("refuses a playlist before creating anything", async () => {
      const title = `${tag} playlist`;
      const error = await refusal(
        startTopicFromLink({
          url: "https://www.youtube.com/playlist?list=PLabc123",
          title,
          depth: "learn",
        }),
      );
      expect(error).toBeInstanceOf(ServiceError);
      expect((error as ServiceError).message).toBe(PLAYLIST_NOTICE);
      expect(await topicsTitled(title)).toHaveLength(0);
      expect(enqueueMock).not.toHaveBeenCalled();
    });

    it.each([["Rust"], ["a\nb"], [""], ["ftp://example.com/x"]])(
      "refuses %j as a link",
      async (input) => {
        const error = await refusal(startTopicFromLink({ url: input, depth: "learn" }));
        expect(error).toBeInstanceOf(ServiceError);
        expect((error as ServiceError).message).toMatch(/web address/);
      },
    );

    it("deletes the new topic when the source cannot be queued", async () => {
      enqueueMock.mockRejectedValueOnce(new Error("queue down"));
      const title = `${tag} rollback link`;
      const error = await refusal(startTopicFromLink({ url: url("x"), title, depth: "learn" }));
      expect(error).toBeInstanceOf(ServiceError);
      expect((error as ServiceError).code).toBe("unavailable");
      expect(await topicsTitled(title)).toHaveLength(0);
    });

    it("rejects an invalid depth without leaving a topic", async () => {
      const title = `${tag} bad depth`;
      const error = await refusal(
        startTopicFromLink({ url: url("y"), title, depth: "expert" as never }),
      );
      expect(error).toBeInstanceOf(ZodError);
      expect(await topicsTitled(title)).toHaveLength(0);
    });
  });

  describe("startTopicFromPaste", () => {
    it("titles the topic with the first line and stores a paste source", async () => {
      const started = await startTopicFromPaste({
        text: `${tag} closures\n\nA closure keeps its scope alive.`,
        depth: "learn",
      });
      const [topic] = await topicsTitled(`${tag} closures`);
      expect(topic?.id).toBe(started.topicId);
      const [row] = await sourcesOf(started.topicId);
      expect(row).toMatchObject({
        type: "text",
        origin: "paste",
        title: `${tag} closures`,
        status: "pending",
      });
    });

    it("refuses empty text, and rolls back when the paste is too large", async () => {
      expect(await refusal(startTopicFromPaste({ text: "   ", depth: "learn" }))).toBeInstanceOf(
        ServiceError,
      );
      const title = `${tag} huge paste`;
      const error = await refusal(
        startTopicFromPaste({ text: "x".repeat(2_000_001), title, depth: "learn" }),
      );
      expect(error).toBeInstanceOf(ZodError);
      expect(await topicsTitled(title)).toHaveLength(0);
    });
  });

  describe("startTopicFromUpload", () => {
    const bytes = Buffer.from("# Notes\n\nSome study notes.\n");

    it("names the topic after the file and queues the upload", async () => {
      const started = await startTopicFromUpload({
        upload: { filename: `${tag}-notes.md`, mimeType: "text/markdown", bytes },
        depth: "learn",
      });
      const [topic] = await topicsTitled(`${tag}-notes`);
      expect(topic?.id).toBe(started.topicId);
      const [row] = await sourcesOf(started.topicId);
      expect(row).toMatchObject({ origin: "upload", type: "text", status: "pending" });
      expect(row?.meta).toMatchObject({ originalName: `${tag}-notes.md`, uploadKind: "markdown" });
    });

    it("leaves no topic behind for an unsupported or empty file", async () => {
      const title = `${tag} bad upload`;
      const unsupported = await refusal(
        startTopicFromUpload({
          upload: { filename: "a.exe", mimeType: "", bytes },
          title,
          depth: "learn",
        }),
      );
      expect(unsupported).toBeInstanceOf(ServiceError);
      const empty = await refusal(
        startTopicFromUpload({
          upload: { filename: "a.md", mimeType: "", bytes: Buffer.alloc(0) },
          title,
          depth: "learn",
        }),
      );
      expect((empty as ServiceError).message).toMatch(/empty/);
      expect(await topicsTitled(title)).toHaveLength(0);
    });
  });

  describe("startTopicFromSubject", () => {
    it("creates a topic named after the subject, with no source and no queued job", async () => {
      const started = await startTopicFromSubject({
        subject: `  ${tag}  linear   algebra `,
        depth: "skim",
      });
      const [topic] = await topicsTitled(`${tag} linear algebra`);
      expect(topic?.id).toBe(started.topicId);
      expect(started.sourceId).toBeNull();
      expect(await sourcesOf(started.topicId)).toHaveLength(0);
      expect(enqueueMock).not.toHaveBeenCalled();
    });

    it("refuses a blank subject", async () => {
      expect(
        await refusal(startTopicFromSubject({ subject: "  ", depth: "learn" })),
      ).toBeInstanceOf(ServiceError);
    });
  });
});
