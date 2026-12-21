// getLearnHub against real Postgres. The job queue is stubbed and nothing calls a model or fetches
// a page. The development database is shared, so every assertion looks only at this run's fixtures
// (titles and hosts carry a per-run tag); everything created is deleted afterwards. Skipped when
// Postgres is down.
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

import { db, pool } from "@/server/db/client";
import {
  learningTopics,
  librarySources,
  programCourses,
  programs,
  sources,
} from "@/server/db/schema";
import type { LibraryEntry } from "@/server/services/library";
import { addLibrarySource } from "@/server/services/library";
import {
  SUGGESTION_LIMIT,
  getLearnHub,
  groupSuggestions,
  type LearnHub,
  type LearnItem,
} from "@/server/services/learn";
import { createProgram, getProgram } from "@/server/services/programs";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[learn-service.test] Postgres is not reachable; skipping integration tests.");
}

const run = crypto.randomUUID().slice(0, 8);
const tag = `BE-${run}`;
const host = `be-${run}.example.com`;
const subject = `zz${run}`;

const entry = (n: number, over: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id: `id-${n}`,
  url: `https://example.com/${n}`,
  title: `Entry ${n}`,
  kind: "article",
  domain: "example.com",
  subjects: ["rust"],
  note: null,
  status: "approved",
  origin: "owner",
  usedInTopics: 0,
  createdAt: new Date(0),
  reviewedAt: null,
  ...over,
});

describe("groupSuggestions", () => {
  it("drops used entries, caps the total and groups by first subject in order", () => {
    const entries = [
      entry(1, { subjects: ["rust", "systems"] }),
      entry(2, { usedInTopics: 3 }),
      entry(3, { subjects: ["go"] }),
      entry(4, { subjects: [] }),
      entry(5, { subjects: ["rust"] }),
      entry(6, { subjects: ["go"] }),
    ];
    const groups = groupSuggestions(entries);
    expect(groups.map((g) => [g.subject, g.entries.map((e) => e.id)])).toEqual([
      ["rust", ["id-1", "id-5"]],
      ["go", ["id-3"]],
      [null, ["id-4"]],
    ]);
    const total = groups.reduce((n, g) => n + g.entries.length, 0);
    expect(total).toBe(SUGGESTION_LIMIT);
    expect(groups[0]?.entries[0]).toEqual({
      id: "id-1",
      title: "Entry 1",
      url: "https://example.com/1",
      domain: "example.com",
      kind: "article",
    });
  });

  it("is empty when every entry is used", () => {
    expect(groupSuggestions([entry(1, { usedInTopics: 1 })])).toEqual([]);
  });
});

describe.skipIf(!dbUp)("getLearnHub", () => {
  const now = new Date("2025-03-12T18:00:00Z");
  const topicIds: string[] = [];
  const programIds: string[] = [];
  let hub: LearnHub;
  let standalone: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let courseTopic: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let programId: string;
  let ingestingTopicId: string;
  let readyTopicId: string;
  let failedTopicId: string;
  let bareTopicId: string;
  let usedEntryId: string;
  let unusedEntryId: string;

  const item = (kind: LearnItem["kind"], id: string) =>
    hub.items.find((i) => i.kind === kind && i.id === id);

  async function bareTopic(title: string) {
    const [topic] = await db.insert(learningTopics).values({ title, depth: "skim" }).returning();
    topicIds.push(topic!.id);
    return topic!.id;
  }

  beforeAll(async () => {
    standalone = await seedTopicWithQuiz(db, `${tag} standalone`);
    courseTopic = await seedTopicWithQuiz(db, `${tag} course topic`);
    topicIds.push(standalone.topicId, courseTopic.topicId);

    ({ programId } = await createProgram({
      title: `${tag} program`,
      subject,
      depth: "working",
      courses: [{ title: `${tag} first` }, { title: `${tag} second` }],
    }));
    programIds.push(programId);
    const program = await getProgram(programId);
    await db
      .update(programCourses)
      .set({ topicId: courseTopic.topicId })
      .where(eq(programCourses.id, program.courses[0]!.id));

    ingestingTopicId = await bareTopic(`${tag} ingesting`);
    await db.insert(sources).values({
      topicId: ingestingTopicId,
      type: "article",
      origin: "url",
      url: `https://${host}/reading`,
      status: "fetching",
    });
    readyTopicId = await bareTopic(`${tag} ready`);
    await db.insert(sources).values({
      topicId: readyTopicId,
      type: "text",
      origin: "paste",
      title: "Ready notes",
      status: "ready",
    });
    failedTopicId = await bareTopic(`${tag} failed`);
    await db.insert(sources).values({
      topicId: failedTopicId,
      type: "article",
      origin: "url",
      url: `https://${host}/broken`,
      status: "failed",
      error: "That page could not be reached.",
    });
    bareTopicId = await bareTopic(`${tag} bare`);

    const used = await addLibrarySource({
      url: `https://${host}/used`,
      title: `${tag} used entry`,
      subjects: [subject],
    });
    const unused = await addLibrarySource({
      url: `https://${host}/unused`,
      title: `${tag} unused entry`,
      subjects: [subject],
    });
    usedEntryId = used.id;
    unusedEntryId = unused.id;
    await db.insert(sources).values({
      topicId: await bareTopic(`${tag} uses the library entry`),
      type: "article",
      origin: "url",
      url: used.url,
      status: "ready",
      librarySourceId: used.id,
    });

    hub = await getLearnHub({ clock: () => now });
  });

  afterAll(async () => {
    await db.delete(programs).where(inArray(programs.id, programIds));
    await db.delete(learningTopics).where(inArray(learningTopics.id, topicIds));
    await db.delete(learningTopics).where(like(learningTopics.title, `%${run}%`));
    await db.delete(librarySources).where(like(librarySources.url, `%${host}%`));
    await pool.end();
  });

  it("lists a standalone topic with its progress and next step", () => {
    const row = item("topic", standalone.topicId);
    expect(row).toMatchObject({
      title: `${tag} standalone`,
      href: `/topics/${standalone.topicId}`,
      mastered: 0,
      share: 0,
    });
    expect(row!.total).toBeGreaterThan(1);
    expect(row!.detail).toBe(`${row!.total} modules`);
    expect(row!.nextStep).not.toBeNull();
    expect(row!.nextStep!.href).toContain(
      `/topics/${standalone.topicId}/modules/${standalone.module1}`,
    );
    expect(row!.nextStep!.action.length).toBeGreaterThan(0);
  });

  it("lists a program once, with its course topic under it and not as a row of its own", () => {
    const row = item("program", programId);
    expect(row).toMatchObject({
      title: `${tag} program`,
      href: `/programs/${programId}`,
      detail: "2 courses",
      total: 2,
      mastered: 0,
      share: 0,
    });
    expect(row!.status).toBe("Course 1 of 2");
    expect(row!.nextStep!.detail).toContain(`Course 1: ${tag} first`);
    expect(row!.nextStep!.href).toContain(`/topics/${courseTopic.topicId}`);
    expect(item("topic", courseTopic.topicId)).toBeUndefined();
  });

  it("shows a topic with no path as a standalone row that points at the topic", () => {
    const row = item("topic", bareTopicId);
    expect(row).toMatchObject({ total: 0, share: 0, detail: "No path yet" });
    expect(row!.nextStep).toMatchObject({ href: `/topics/${bareTopicId}` });
  });

  it("sorts rows by last activity, newest first", () => {
    const times = hub.items.map((i) => i.lastActiveAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("counts programs and topics", () => {
    expect(hub.counts.all).toBe(hub.items.length);
    expect(hub.counts.programs).toBe(hub.items.filter((i) => i.kind === "program").length);
    expect(hub.counts.topics).toBe(hub.counts.all - hub.counts.programs);
    expect(hub.counts.programs).toBeGreaterThanOrEqual(1);
  });

  describe("being built", () => {
    const building = (topicId: string) => hub.building.find((b) => b.topicId === topicId);

    it("lists a source that is still being read", () => {
      expect(building(ingestingTopicId)).toMatchObject({
        phase: "ingesting",
        detail: `Reading ${host}`,
        href: `/topics/${ingestingTopicId}`,
        programTitle: null,
      });
    });

    it("lists a topic with a ready source and no map as ready to generate", () => {
      expect(building(readyTopicId)).toMatchObject({
        phase: "ready-to-generate",
        detail: "Ready to generate",
      });
    });

    it("surfaces a failed source with its message", () => {
      expect(building(failedTopicId)).toMatchObject({
        phase: "needs-attention",
        detail: "That page could not be reached.",
      });
    });

    it("leaves out topics that already have a path, or nothing to build from", () => {
      expect(building(standalone.topicId)).toBeUndefined();
      expect(building(courseTopic.topicId)).toBeUndefined();
      expect(building(bareTopicId)).toBeUndefined();
    });
  });

  describe("suggestions", () => {
    it("never offers an entry some topic already uses, and stays within the limit", () => {
      const offered = hub.suggestions.flatMap((g) => g.entries);
      expect(offered.length).toBeLessThanOrEqual(SUGGESTION_LIMIT);
      expect(offered.some((e) => e.id === usedEntryId)).toBe(false);
    });

    it("offers unused approved entries (checked before the limit applies)", async () => {
      const { listLibrary } = await import("@/server/services/library");
      const ours = (await listLibrary({ status: "approved", subject })).find(
        (e) => e.id === unusedEntryId,
      );
      expect(ours?.usedInTopics).toBe(0);
      const grouped = groupSuggestions(ours ? [ours] : []);
      expect(grouped).toEqual([
        {
          subject,
          entries: [expect.objectContaining({ id: unusedEntryId, url: `https://${host}/unused` })],
        },
      ]);
    });
  });

  it("reuses a plan it is given instead of reading Today again", async () => {
    const { getTodayPlanInput } = await import("@/server/services/today");
    const plan = await getTodayPlanInput({ clock: () => now });
    const again = await getLearnHub({ clock: () => now, plan });
    expect(again.items.find((i) => i.id === standalone.topicId)?.nextStep?.href).toBe(
      item("topic", standalone.topicId)?.nextStep?.href,
    );
  });

  it("still lists everything when the plan cannot be read", async () => {
    const original = console.error;
    console.error = () => {};
    try {
      const today = await import("@/server/services/today");
      const spy = vi.spyOn(today, "getTodayPlanInput").mockRejectedValueOnce(new Error("down"));
      const degraded = await getLearnHub({ clock: () => now });
      spy.mockRestore();
      const row = degraded.items.find((i) => i.id === standalone.topicId);
      expect(row).toBeDefined();
      expect(row!.nextStep?.href).toContain(`/modules/${standalone.module1}`);
    } finally {
      console.error = original;
    }
  });
});
