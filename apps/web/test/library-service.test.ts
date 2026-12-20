// The source library against real Postgres. The job queue is stubbed (no worker, no fetching) and
// nothing calls a model. Every row uses a per-run host so tests never touch real library data in
// the development database, and everything created is deleted afterwards. Skipped when Postgres
// is down.
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));

import { db, pool } from "@/server/db/client";
import { learningTopics, librarySources, sources } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import type { StarterPack } from "@/lib/starter-pack";
import {
  TopicPartiallyCreatedError,
  addLibrarySource,
  addLibrarySourceDetailed,
  addLibrarySourcesToTopic,
  archiveLibrarySource,
  importStarterPack,
  listLibrary,
  listStarterPacks,
  listSubjects,
  librarySourcesForTopic,
  reviewLibrarySource,
  saveSourceToLibrary,
  startTopicFromLibrary,
  updateLibrarySource,
} from "@/server/services/library";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[library-service.test] Postgres is not reachable; skipping integration tests.");
}

const run = crypto.randomUUID().slice(0, 8);
const host = `lib-${run}.example.com`;
const url = (path: string) => `https://${host}/${path}`;
// A subject word no other row uses, so subject filters and counts are ours alone.
const subj = `zz${run}`;
const topicIds: string[] = [];

async function newTopic(title: string, goal?: string) {
  const [topic] = await db
    .insert(learningTopics)
    .values({ title, goal: goal ?? null, depth: "skim" })
    .returning();
  topicIds.push(topic!.id);
  return topic!.id;
}

async function rejection(promise: Promise<unknown>): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

const rowsFor = () =>
  db
    .select()
    .from(librarySources)
    .where(like(librarySources.url, `%${host}%`));
const ours = <T extends { url: string }>(entries: T[]) =>
  entries.filter((e) => e.url.includes(host));

describe.skipIf(!dbUp)("source library", () => {
  beforeEach(() => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    if (topicIds.length)
      await db.delete(learningTopics).where(inArray(learningTopics.id, topicIds));
    await db.delete(librarySources).where(like(librarySources.url, `%${host}%`));
    await pool.end();
  });

  // ── Adding ────────────────────────────────────────────────────────────────

  describe("addLibrarySource", () => {
    it("adds an approved owner entry with normalized subjects and inferred kind and domain", async () => {
      const entry = await addLibrarySource({
        url: url("guide"),
        title: "  The guide ",
        subjects: ["JavaScript", " javascript ", "Web APIs"],
        note: " handy ",
      });
      expect(entry).toMatchObject({
        url: url("guide"),
        title: "The guide",
        kind: "article",
        domain: host,
        subjects: ["javascript", "web-apis"],
        note: "handy",
        status: "approved",
        origin: "owner",
        usedInTopics: 0,
      });
      expect(entry.reviewedAt).toBeInstanceOf(Date);
    });

    it("treats the same page written several ways as one entry", async () => {
      const first = await addLibrarySource({ url: url("same"), title: "Same", subjects: ["x"] });
      const second = await addLibrarySource({
        url: `${url("same/")}?utm_source=news#top`,
        title: "Other title",
        subjects: ["y"],
      });
      expect(second.id).toBe(first.id);
      expect(second.title).toBe("Same");
      const rows = await rowsFor();
      expect(rows.filter((r) => r.url === url("same"))).toHaveLength(1);
    });

    it("says when the page was already there and keeps the existing details", async () => {
      const first = await addLibrarySourceDetailed({
        url: url("dup-flag"),
        title: "Original",
        subjects: ["a"],
        note: "keep me",
      });
      expect(first.existed).toBe(false);
      const again = await addLibrarySourceDetailed({
        url: `${url("dup-flag")}/?utm_source=x`,
        title: "Different title",
        subjects: ["b"],
        note: "new note",
      });
      expect(again.existed).toBe(true);
      expect(again.entry).toMatchObject({
        id: first.entry.id,
        title: "Original",
        subjects: ["a"],
        note: "keep me",
      });
    });

    it("treats a host with a trailing dot as the same entry", async () => {
      const first = await addLibrarySource({ url: url("dot"), title: "Dot", subjects: ["x"] });
      const dotted = await addLibrarySource({
        url: `https://${host}./dot`,
        title: "Dot again",
        subjects: ["x"],
      });
      expect(dotted.id).toBe(first.id);
    });

    it("approves a proposed, rejected or archived entry the owner adds by hand", async () => {
      for (const status of ["proposed", "rejected", "archived"] as const) {
        const [row] = await db
          .insert(librarySources)
          .values({
            url: url(`was-${status}`),
            title: status,
            kind: "article",
            domain: host,
            subjects: ["x"],
            status,
            origin: "starter_pack",
          })
          .returning();
        const entry = await addLibrarySource({
          url: url(`was-${status}`),
          title: "ignored",
          subjects: ["x"],
        });
        expect(entry.id).toBe(row!.id);
        expect(entry.status).toBe("approved");
        expect(entry.reviewedAt).toBeInstanceOf(Date);
        expect(entry.origin).toBe("starter_pack");
      }
    });

    it("refuses bad input with a readable message", async () => {
      const base = { url: url("bad"), title: "T", subjects: ["x"] };
      expect(
        (await rejection(addLibrarySource({ ...base, url: "ftp://x.com/a" }))).message,
      ).toMatch(/full web address/);
      expect((await rejection(addLibrarySource({ ...base, title: "  " }))).message).toMatch(
        /title/,
      );
      expect((await rejection(addLibrarySource({ ...base, subjects: [] }))).message).toMatch(
        /at least one subject/,
      );
      const nine = Array.from({ length: 9 }, (_, i) => `s${i}`);
      expect((await rejection(addLibrarySource({ ...base, subjects: nine }))).message).toMatch(
        /at most 8/,
      );
    });

    it("infers youtube and pdf kinds", async () => {
      const pdf = await addLibrarySource({ url: url("book.pdf"), title: "Book", subjects: ["x"] });
      expect(pdf.kind).toBe("pdf");
      const yt = await addLibrarySource({
        url: `https://youtu.be/${run.padEnd(11, "a")}`,
        title: "Video",
        subjects: ["x"],
      });
      expect(yt.kind).toBe("youtube");
      expect(yt.url).toBe(`https://www.youtube.com/watch?v=${run.padEnd(11, "a")}`);
      await db.delete(librarySources).where(eq(librarySources.id, yt.id));
    });
  });

  // ── Review, edit, archive and lists ───────────────────────────────────────

  describe("review, update, archive and lists", () => {
    it("updates title, subjects and note, and clears a note with an empty string", async () => {
      const entry = await addLibrarySource({
        url: url("edit"),
        title: "Old",
        subjects: ["a"],
        note: "n",
      });
      const updated = await updateLibrarySource(entry.id, {
        title: "New",
        subjects: ["B", "c d"],
        note: "",
      });
      expect(updated).toMatchObject({ title: "New", subjects: ["b", "c-d"], note: null });
      const untouched = await updateLibrarySource(entry.id, { title: "Newer" });
      expect(untouched.subjects).toEqual(["b", "c-d"]);
      expect((await rejection(updateLibrarySource(entry.id, { subjects: [] }))).message).toMatch(
        /at least one subject/,
      );
      expect((await rejection(updateLibrarySource(crypto.randomUUID(), {}))).code).toBe(
        "not_found",
      );
      expect((await rejection(updateLibrarySource("nope", {}))).code).toBe("not_found");
    });

    it("approves and rejects, stamping the review time", async () => {
      const [row] = await db
        .insert(librarySources)
        .values({
          url: url("review"),
          title: "Review me",
          kind: "article",
          domain: host,
          subjects: [subj],
          status: "proposed",
          origin: "starter_pack",
        })
        .returning();
      expect(row!.reviewedAt).toBeNull();
      const rejected = await reviewLibrarySource(row!.id, "reject");
      expect(rejected.status).toBe("rejected");
      expect(rejected.reviewedAt).toBeInstanceOf(Date);
      const approved = await reviewLibrarySource(row!.id, "approve");
      expect(approved.status).toBe("approved");
    });

    it("hides archived entries from lists and keeps them in the database", async () => {
      const subject = `arch${run}`;
      const entry = await addLibrarySource({
        url: url("arch"),
        title: "Arch",
        subjects: [subject],
      });
      expect(ours(await listLibrary({ subject })).map((e) => e.id)).toContain(entry.id);
      expect((await listSubjects()).find((s) => s.subject === subject)?.count).toBe(1);
      await archiveLibrarySource(entry.id);
      expect(ours(await listLibrary({ subject })).map((e) => e.id)).not.toContain(entry.id);
      expect(ours(await listLibrary({ status: "all" })).map((e) => e.id)).not.toContain(entry.id);
      expect(ours(await listLibrary({ status: "archived" })).map((e) => e.id)).toContain(entry.id);
      expect((await listSubjects()).some((s) => s.subject === subject)).toBe(false);
    });

    it("filters by status, subject (normalized) and search text", async () => {
      const subject = `filt${run}`;
      const a = await addLibrarySource({
        url: url("filter-a"),
        title: "Alpha closures",
        subjects: [subject],
        note: "about scope",
      });
      const b = await addLibrarySource({
        url: url("filter-b"),
        title: "Beta loops",
        subjects: [subject, "other"],
      });
      await db
        .update(librarySources)
        .set({ status: "proposed" })
        .where(eq(librarySources.id, b.id));

      const approvedOnly = ours(await listLibrary({ subject: subject.toUpperCase() }));
      expect(approvedOnly.map((e) => e.id)).toEqual([a.id]);
      expect(ours(await listLibrary({ status: "proposed", subject })).map((e) => e.id)).toEqual([
        b.id,
      ]);
      expect(
        ours(await listLibrary({ status: "all", subject }))
          .map((e) => e.id)
          .toSorted(),
      ).toEqual([a.id, b.id].toSorted());
      expect(ours(await listLibrary({ query: "CLOSURES", subject })).map((e) => e.id)).toEqual([
        a.id,
      ]);
      expect(ours(await listLibrary({ query: "about scope", subject })).map((e) => e.id)).toEqual([
        a.id,
      ]);
      expect(ours(await listLibrary({ query: "filter-a", subject })).map((e) => e.id)).toEqual([
        a.id,
      ]);
      expect(await listLibrary({ query: "100%_never", subject })).toEqual([]);
    });

    it("counts subjects over approved entries only", async () => {
      const subject = `cnt${run}`;
      await addLibrarySource({ url: url("c1"), title: "C1", subjects: [subject] });
      await addLibrarySource({ url: url("c2"), title: "C2", subjects: [subject, `${subject}-b`] });
      const [proposed] = await db
        .insert(librarySources)
        .values({
          url: url("c3"),
          title: "C3",
          kind: "article",
          domain: host,
          subjects: [subject, `${subject}-only-proposed`],
          status: "proposed",
          origin: "starter_pack",
        })
        .returning();
      const subjects = await listSubjects();
      expect(subjects.find((s) => s.subject === subject)?.count).toBe(2);
      expect(subjects.find((s) => s.subject === `${subject}-b`)?.count).toBe(1);
      expect(subjects.some((s) => s.subject === `${subject}-only-proposed`)).toBe(false);
      await db.delete(librarySources).where(eq(librarySources.id, proposed!.id));
    });
  });

  // ── Starter packs ─────────────────────────────────────────────────────────

  describe("starter packs", () => {
    const pack: StarterPack = {
      subject: `pack${run}`,
      label: "Test pack",
      entries: [1, 2, 3].map((n) => ({
        url: url(`pack-${n}`),
        title: `Pack ${n}`,
        kind: "article" as const,
        subjects: [`pack${run}`],
        note: "suggested",
      })),
    };

    it("imports entries as proposed starter-pack entries and is idempotent", async () => {
      const first = await importStarterPack(pack.subject.toUpperCase(), [pack]);
      expect(first).toEqual({ added: 3, skipped: 0 });
      const rows = (await rowsFor()).filter((r) => r.url.includes("pack-"));
      expect(rows).toHaveLength(3);
      for (const row of rows) {
        expect(row).toMatchObject({
          status: "proposed",
          origin: "starter_pack",
          note: "suggested",
        });
        expect(row.reviewedAt).toBeNull();
      }
      expect(await importStarterPack(pack.subject, [pack])).toEqual({ added: 0, skipped: 3 });
      expect((await rowsFor()).filter((r) => r.url.includes("pack-"))).toHaveLength(3);
    });

    it("never re-adds a rejected or archived URL and does not approve anything", async () => {
      const rows = (await rowsFor()).filter((r) => r.url.includes("pack-"));
      const [one, two] = rows;
      await reviewLibrarySource(one!.id, "reject");
      await archiveLibrarySource(two!.id);
      expect(await importStarterPack(pack.subject, [pack])).toEqual({ added: 0, skipped: 3 });
      const after = new Map((await rowsFor()).map((r) => [r.id, r.status]));
      expect(after.get(one!.id)).toBe("rejected");
      expect(after.get(two!.id)).toBe("archived");
    });

    it("lists packs with how many entries are already in the library", async () => {
      const [listed] = await listStarterPacks([pack]);
      expect(listed).toEqual({
        subject: pack.subject,
        label: "Test pack",
        entryCount: 3,
        alreadyInLibrary: 3,
      });
      const [fresh] = await listStarterPacks([
        { ...pack, entries: pack.entries.map((e) => ({ ...e, url: `${e.url}-new` })) },
      ]);
      expect(fresh!.alreadyInLibrary).toBe(0);
    });

    it("refuses an unknown subject", async () => {
      expect((await rejection(importStarterPack("no-such-pack", [pack]))).code).toBe("not_found");
    });

    it("lists the shipped JavaScript pack", async () => {
      const javascript = (await listStarterPacks()).find((p) => p.subject === "javascript");
      expect(javascript).toMatchObject({ label: "JavaScript", entryCount: 5 });
    });
  });

  // ── Topics ────────────────────────────────────────────────────────────────

  describe("library sources and topics", () => {
    it("splits approved, not-yet-added entries into suggested and other", async () => {
      const topicId = await newTopic(`Learning ${subj} deeply`);
      const match = await addLibrarySource({
        url: url("t-match"),
        title: "Match",
        subjects: [subj],
      });
      const nomatch = await addLibrarySource({
        url: url("t-other"),
        title: "Other",
        subjects: [`unrelated${run}`],
      });
      const [proposed] = await db
        .insert(librarySources)
        .values({
          url: url("t-proposed"),
          title: "Proposed",
          kind: "article",
          domain: host,
          subjects: [subj],
          status: "proposed",
          origin: "starter_pack",
        })
        .returning();

      const { suggested, other } = await librarySourcesForTopic(topicId);
      expect(suggested.map((e) => e.id)).toContain(match.id);
      expect(suggested.map((e) => e.id)).not.toContain(nomatch.id);
      expect(other.map((e) => e.id)).toContain(nomatch.id);
      for (const e of [...suggested, ...other]) {
        expect(e.status).toBe("approved");
        expect(e.id).not.toBe(proposed!.id);
      }
    });

    it("matches on the goal too, and refuses a missing topic", async () => {
      const topicId = await newTopic("Something else", `Get good at ${subj}`);
      const entry = await addLibrarySource({ url: url("t-goal"), title: "Goal", subjects: [subj] });
      expect((await librarySourcesForTopic(topicId)).suggested.map((e) => e.id)).toContain(
        entry.id,
      );
      expect((await rejection(librarySourcesForTopic(crypto.randomUUID()))).code).toBe("not_found");
    });

    it("adds sources through addUrlSource, linked and queued, and leaves them out of the picker", async () => {
      const topicId = await newTopic(`Topic ${subj} add`);
      const entry = await addLibrarySource({
        url: url("t-add"),
        title: "Add me",
        subjects: [subj],
      });

      expect(await addLibrarySourcesToTopic(topicId, [entry.id, entry.id])).toEqual({ added: 1 });
      const [row] = await db.select().from(sources).where(eq(sources.topicId, topicId));
      expect(row).toMatchObject({
        type: "article",
        origin: "url",
        url: url("t-add"),
        status: "pending",
        librarySourceId: entry.id,
      });
      expect(enqueueMock).toHaveBeenCalledTimes(1);
      expect(enqueueMock).toHaveBeenCalledWith(expect.any(String), { sourceId: row!.id });

      const picker = await librarySourcesForTopic(topicId);
      expect([...picker.suggested, ...picker.other].map((e) => e.id)).not.toContain(entry.id);
      expect(await addLibrarySourcesToTopic(topicId, [entry.id])).toEqual({ added: 0 });
      expect(enqueueMock).toHaveBeenCalledTimes(1);
    });

    it("leaves out an entry whose page is already a plain source on the topic", async () => {
      const topicId = await newTopic(`Topic ${subj} plain`);
      const entry = await addLibrarySource({
        url: url("t-plain"),
        title: "Plain",
        subjects: [subj],
      });
      await db.insert(sources).values({
        topicId,
        type: "article",
        origin: "url",
        url: `${url("t-plain")}/?utm_source=x`,
      });
      const picker = await librarySourcesForTopic(topicId);
      expect([...picker.suggested, ...picker.other].map((e) => e.id)).not.toContain(entry.id);
    });

    it("refuses entries that are not approved, naming them, and adds nothing", async () => {
      const topicId = await newTopic(`Topic ${subj} refuse`);
      const good = await addLibrarySource({ url: url("t-good"), title: "Good", subjects: [subj] });
      const [pending] = await db
        .insert(librarySources)
        .values({
          url: url("t-pending"),
          title: "Still pending",
          kind: "article",
          domain: host,
          subjects: [subj],
          status: "proposed",
          origin: "starter_pack",
        })
        .returning();
      const error = await rejection(addLibrarySourcesToTopic(topicId, [good.id, pending!.id]));
      expect(error.message).toContain('"Still pending"');
      expect(await db.select().from(sources).where(eq(sources.topicId, topicId))).toHaveLength(0);
      expect((await rejection(addLibrarySourcesToTopic(topicId, []))).message).toMatch(
        /at least one/,
      );
      expect((await rejection(addLibrarySourcesToTopic(topicId, ["nope"]))).code).toBe("not_found");
      expect((await rejection(addLibrarySourcesToTopic(topicId, [crypto.randomUUID()]))).code).toBe(
        "not_found",
      );
    });

    it("names the source that could not be queued", async () => {
      const topicId = await newTopic(`Topic ${subj} queue`);
      const a = await addLibrarySource({ url: url("q-a"), title: "Queue A", subjects: [subj] });
      const b = await addLibrarySource({ url: url("q-b"), title: "Queue B", subjects: [subj] });
      enqueueMock.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("down"));
      const error = await rejection(addLibrarySourcesToTopic(topicId, [a.id, b.id]));
      expect(error.message).toContain('"Queue B"');
      expect(error.message).toContain("1 earlier source");
      const rows = await db.select().from(sources).where(eq(sources.topicId, topicId));
      expect(rows.map((r) => r.librarySourceId)).toEqual([a.id]);
    });

    it("counts distinct topics in usedInTopics", async () => {
      const entry = await addLibrarySource({ url: url("used"), title: "Used", subjects: [subj] });
      const t1 = await newTopic(`Used one ${subj}`);
      const t2 = await newTopic(`Used two ${subj}`);
      await addLibrarySourcesToTopic(t1, [entry.id]);
      await addLibrarySourcesToTopic(t2, [entry.id]);
      // A second source on the same topic still counts that topic once.
      await db.insert(sources).values({
        topicId: t1,
        type: "article",
        origin: "url",
        url: url("used-again"),
        librarySourceId: entry.id,
      });
      const [listed] = ours(await listLibrary({ query: "used", subject: subj })).filter(
        (e) => e.id === entry.id,
      );
      expect(listed!.usedInTopics).toBe(2);
    });

    it("keeps topic links when an entry is archived, and hides it from the picker", async () => {
      const topicId = await newTopic(`Topic ${subj} archive`);
      const other = await newTopic(`Topic ${subj} archive other`);
      const entry = await addLibrarySource({ url: url("keep"), title: "Keep", subjects: [subj] });
      await addLibrarySourcesToTopic(topicId, [entry.id]);
      await archiveLibrarySource(entry.id);

      const [row] = await db.select().from(sources).where(eq(sources.topicId, topicId));
      expect(row!.librarySourceId).toBe(entry.id);
      const picker = await librarySourcesForTopic(other);
      expect([...picker.suggested, ...picker.other].map((e) => e.id)).not.toContain(entry.id);
      expect((await rejection(addLibrarySourcesToTopic(other, [entry.id]))).message).toMatch(
        /Approve/,
      );
    });

    it("clears the link, not the topic source, if a library row is deleted", async () => {
      const topicId = await newTopic(`Topic ${subj} delete`);
      const entry = await addLibrarySource({ url: url("del"), title: "Del", subjects: [subj] });
      await addLibrarySourcesToTopic(topicId, [entry.id]);
      await db.delete(librarySources).where(eq(librarySources.id, entry.id));
      const [row] = await db.select().from(sources).where(eq(sources.topicId, topicId));
      expect(row).toBeDefined();
      expect(row!.librarySourceId).toBeNull();
    });
  });

  // ── Save to library ───────────────────────────────────────────────────────

  describe("saveSourceToLibrary", () => {
    it("creates an approved entry for a web source and links it, idempotently", async () => {
      const topicId = await newTopic(`Topic ${subj} save`);
      const [source] = await db
        .insert(sources)
        .values({
          topicId,
          type: "article",
          origin: "url",
          url: `${url("saved")}/?utm_source=x#frag`,
          title: "From the page",
        })
        .returning();
      const entry = await saveSourceToLibrary(source!.id, { subjects: ["Saved Things"] });
      expect(entry).toMatchObject({
        url: url("saved"),
        title: "From the page",
        subjects: ["saved-things"],
        status: "approved",
        origin: "owner",
        usedInTopics: 1,
      });
      const [linked] = await db.select().from(sources).where(eq(sources.id, source!.id));
      expect(linked!.librarySourceId).toBe(entry.id);
      expect((await saveSourceToLibrary(source!.id, { subjects: ["other"] })).id).toBe(entry.id);
    });

    it("re-approves an already linked entry that was archived or rejected", async () => {
      const topicId = await newTopic(`Topic ${subj} resave`);
      for (const status of ["archived", "rejected"] as const) {
        const entry = await addLibrarySource({
          url: url(`resave-${status}`),
          title: `Resave ${status}`,
          subjects: ["x"],
        });
        const [source] = await db
          .insert(sources)
          .values({
            topicId,
            type: "article",
            origin: "url",
            url: entry.url,
            librarySourceId: entry.id,
          })
          .returning();
        await db
          .update(librarySources)
          .set({ status, reviewedAt: null })
          .where(eq(librarySources.id, entry.id));

        const saved = await saveSourceToLibrary(source!.id, { subjects: ["y"] });
        expect(saved.id).toBe(entry.id);
        expect(saved.status).toBe("approved");
        expect(saved.reviewedAt).toBeInstanceOf(Date);
        // The entry keeps its own details; only the review state changed.
        expect(saved.subjects).toEqual(["x"]);
      }
    });

    it("uses the given title, and approves and links an existing proposed entry", async () => {
      const topicId = await newTopic(`Topic ${subj} save two`);
      const [proposed] = await db
        .insert(librarySources)
        .values({
          url: url("saved-existing"),
          title: "Proposed title",
          kind: "article",
          domain: host,
          subjects: ["x"],
          status: "proposed",
          origin: "starter_pack",
        })
        .returning();
      const [source] = await db
        .insert(sources)
        .values({ topicId, type: "article", origin: "url", url: url("saved-existing") })
        .returning();
      const entry = await saveSourceToLibrary(source!.id, { subjects: ["y"], title: "Mine" });
      expect(entry.id).toBe(proposed!.id);
      expect(entry.status).toBe("approved");
      const [titled] = await db
        .insert(sources)
        .values({ topicId, type: "article", origin: "url", url: url("saved-titled") })
        .returning();
      expect(
        (await saveSourceToLibrary(titled!.id, { subjects: ["y"], title: "Mine" })).title,
      ).toBe("Mine");
    });

    it("refuses paste, upload and capture sources", async () => {
      const topicId = await newTopic(`Topic ${subj} save three`);
      const message = "Only web sources can be saved to the library for now.";
      for (const [type, origin] of [
        ["text", "paste"],
        ["pdf", "upload"],
        ["article", "extension"],
      ] as const) {
        const [source] = await db
          .insert(sources)
          .values({
            topicId,
            type,
            origin,
            title: origin,
            url: origin === "extension" ? url("ext") : null,
          })
          .returning();
        expect(
          (await rejection(saveSourceToLibrary(source!.id, { subjects: ["x"] }))).message,
        ).toBe(message);
      }
    });

    it("needs a subject, and a real source", async () => {
      const topicId = await newTopic(`Topic ${subj} save four`);
      const [source] = await db
        .insert(sources)
        .values({ topicId, type: "article", origin: "url", url: url("saved-nosubject") })
        .returning();
      expect((await rejection(saveSourceToLibrary(source!.id, { subjects: [] }))).message).toMatch(
        /at least one subject/,
      );
      expect(
        (await rejection(saveSourceToLibrary(crypto.randomUUID(), { subjects: ["x"] }))).code,
      ).toBe("not_found");
    });
  });

  // ── Start a topic ─────────────────────────────────────────────────────────

  describe("startTopicFromLibrary", () => {
    it("creates a topic with every chosen source queued and linked", async () => {
      const a = await addLibrarySource({ url: url("s-a"), title: "Start A", subjects: [subj] });
      const b = await addLibrarySource({ url: url("s-b"), title: "Start B", subjects: [subj] });
      const { topicId } = await startTopicFromLibrary({
        title: `Started ${subj}`,
        depth: "learn",
        goal: "Learn it",
        librarySourceIds: [a.id, b.id],
      });
      topicIds.push(topicId);
      const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
      expect(topic).toMatchObject({ title: `Started ${subj}`, depth: "learn", goal: "Learn it" });
      const rows = await db.select().from(sources).where(eq(sources.topicId, topicId));
      expect(rows.map((r) => r.librarySourceId).toSorted()).toEqual([a.id, b.id].toSorted());
      expect(rows.every((r) => r.status === "pending")).toBe(true);
      expect(enqueueMock).toHaveBeenCalledTimes(2);
    });

    it("creates nothing when a pick is not approved, or the topic input is bad", async () => {
      const [pending] = await db
        .insert(librarySources)
        .values({
          url: url("s-pending"),
          title: "Start pending",
          kind: "article",
          domain: host,
          subjects: [subj],
          status: "proposed",
          origin: "starter_pack",
        })
        .returning();
      const title = `Never made ${subj}`;
      const error = await rejection(
        startTopicFromLibrary({ title, depth: "skim", librarySourceIds: [pending!.id] }),
      );
      expect(error.message).toContain('"Start pending"');
      expect(
        (await rejection(startTopicFromLibrary({ title, depth: "skim", librarySourceIds: [] })))
          .message,
      ).toMatch(/at least one/);
      const made = await db.select().from(learningTopics).where(eq(learningTopics.title, title));
      expect(made).toHaveLength(0);
    });

    it("keeps the topic and names the source that failed to queue", async () => {
      const a = await addLibrarySource({ url: url("p-a"), title: "Partial A", subjects: [subj] });
      const b = await addLibrarySource({ url: url("p-b"), title: "Partial B", subjects: [subj] });
      enqueueMock.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("down"));
      let caught: unknown;
      try {
        await startTopicFromLibrary({
          title: `Partial ${subj}`,
          depth: "skim",
          librarySourceIds: [a.id, b.id],
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(TopicPartiallyCreatedError);
      const partial = caught as TopicPartiallyCreatedError;
      topicIds.push(partial.topicId);
      expect(partial.message).toContain('"Partial B"');
      expect(
        await db.select().from(learningTopics).where(eq(learningTopics.id, partial.topicId)),
      ).toHaveLength(1);
      const rows = await db.select().from(sources).where(eq(sources.topicId, partial.topicId));
      expect(rows.map((r) => r.librarySourceId)).toEqual([a.id]);
    });
  });
});
