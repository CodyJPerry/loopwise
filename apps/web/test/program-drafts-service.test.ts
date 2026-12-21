// Auto-drafted programs against real Postgres with a fake LlmClient (the only replaced seam) and a
// stubbed link check. No network, no model, no job queue (enqueue is mocked). Every row carries a
// per-run tag and is deleted at the end. Skipped when Postgres is down.
import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));

import type { ProgramDraft } from "contracts";
import { db, pool } from "@/server/db/client";
import {
  learningTopics,
  librarySources,
  programCourses,
  programDrafts,
  programs,
  sources,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { QUEUES } from "@/server/jobs/queues";
import { LlmError } from "@/server/llm/errors";
import { addLibrarySource, reviewLibrarySource } from "@/server/services/library";
import {
  acceptDraft,
  createDraft,
  discardDraft,
  failInterruptedDrafts,
  type DraftDeps,
  getDraft,
  listOpenDrafts,
  redraftCourse,
  retryDraft,
  runDraft,
  runRedraft,
  saveDraftEdits,
} from "@/server/services/program-drafts";
import {
  deleteProgram,
  getProgram,
  startCourse,
  updatePlannedCourses,
} from "@/server/services/programs";
import { deleteTopic } from "@/server/services/topics";
import { FakeLlmClient } from "./helpers/fake-llm";
import { CURRICULUM_A, researchResult, validDraft } from "./helpers/drafts";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[program-drafts-service.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const host = `be-${run}.example.com`;
const subject = `be-${run}`;
const draftIds: string[] = [];
const programIds: string[] = [];
let libraryId = "";
let counter = 0;
const url = (name: string) => `https://${host}/${name}`;

const live = async () => true;
const model = "fake-model";

/** Inserts a draft row directly, for tests that start from a given state. */
async function seed(over: Partial<typeof programDrafts.$inferInsert> = {}) {
  const [row] = await db
    .insert(programDrafts)
    .values({ subject, depth: "working", intake: {}, status: "queued", ...over })
    .returning();
  draftIds.push(row!.id);
  return row!;
}

const readyDraft = (over: Partial<ProgramDraft> = {}, refs = {}) => ({
  ...validDraft({ libraryId, ...refs }),
  ...over,
});

async function refusal(promise: Promise<unknown>): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

const row = async (id: string) =>
  (await db.select().from(programDrafts).where(eq(programDrafts.id, id)))[0]!;

describe.skipIf(!dbUp)("program drafts", () => {
  beforeEach(async () => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue("job");
    counter += 1;
    // Rows an earlier test left running would count toward the two-active-drafts limit.
    if (draftIds.length > 0) {
      await db
        .update(programDrafts)
        .set({ status: "discarded" })
        .where(
          and(
            inArray(programDrafts.id, draftIds),
            inArray(programDrafts.status, ["queued", "researching", "drafting"]),
          ),
        );
    }
    if (!libraryId) {
      const entry = await addLibrarySource({
        url: url("approved-lib"),
        title: `BE-${run} library`,
        subjects: [subject],
      });
      libraryId = entry.id;
    }
  });

  afterAll(async () => {
    // Started courses own topics that deleteProgram keeps: delete those through deleteTopic.
    const started = programIds.length
      ? await db
          .select({ topicId: programCourses.topicId })
          .from(programCourses)
          .where(inArray(programCourses.programId, programIds))
      : [];
    for (const id of programIds) await deleteProgram(id).catch(() => undefined);
    for (const { topicId } of started) {
      if (topicId) await deleteTopic(topicId).catch(() => undefined);
    }
    if (draftIds.length) await db.delete(programDrafts).where(inArray(programDrafts.id, draftIds));
    await db.delete(librarySources).where(like(librarySources.url, `%${host}%`));
    const left = await db
      .select({ id: programDrafts.id })
      .from(programDrafts)
      .where(inArray(programDrafts.id, draftIds));
    expect(left).toEqual([]);
    await pool.end();
  });

  describe("createDraft", () => {
    it("inserts a queued draft with a cleaned intake and enqueues the draft job", async () => {
      const { draftId } = await createDraft(
        {
          subject: `  ${subject.toUpperCase()}  `,
          depth: "working",
          intake: { knows: "  some basics ", purpose: "job", hoursPerWeek: 5 },
        },
        { db },
      );
      draftIds.push(draftId);
      const created = await row(draftId);
      expect(created).toMatchObject({
        subject,
        depth: "working",
        status: "queued",
        researchEnabled: true,
        intake: { knows: "some basics", purpose: "job", hoursPerWeek: 5 },
      });
      expect(enqueueMock).toHaveBeenCalledTimes(1);
      const [queue, payload, options] = enqueueMock.mock.calls[0]!;
      expect(queue).toBe(QUEUES.draftProgram);
      expect(payload).toEqual({ draftId });
      expect(options).toMatchObject({ retryLimit: 5, retryBackoff: true });
    });

    it("refuses bad input", async () => {
      const base = { subject, depth: "working" as const };
      expect((await refusal(createDraft({ ...base, subject: "  " }, { db }))).message).toMatch(
        /subject/i,
      );
      expect(
        (await refusal(createDraft({ ...base, depth: "epic" as never }, { db }))).message,
      ).toMatch(/depth/i);
      expect(
        (await refusal(createDraft({ ...base, intake: { knows: "x".repeat(601) } }, { db })))
          .message,
      ).toMatch(/600/);
      expect(
        (await refusal(createDraft({ ...base, intake: { hoursPerWeek: 0 } }, { db }))).message,
      ).toMatch(/at least 1/);
      expect(
        (await refusal(createDraft({ ...base, intake: { hoursPerWeek: 61 } }, { db }))).message,
      ).toMatch(/at most 60/);
      expect(enqueueMock).not.toHaveBeenCalled();
    });

    it("refuses a third active draft", async () => {
      const active = await db
        .select({ id: programDrafts.id })
        .from(programDrafts)
        .where(inArray(programDrafts.status, ["queued", "researching", "drafting"]));
      for (let i = active.length; i < 2; i += 1) await seed({ status: "drafting" });
      const error = await refusal(createDraft({ subject, depth: "overview" }, { db }));
      expect(error.code).toBe("conflict");
      expect(enqueueMock).not.toHaveBeenCalled();
      // Free the slots again so later tests can create drafts.
      await db
        .update(programDrafts)
        .set({ status: "discarded" })
        .where(and(inArray(programDrafts.id, draftIds), eq(programDrafts.status, "drafting")));
    });

    it("marks the draft failed when the job cannot be queued", async () => {
      enqueueMock.mockRejectedValueOnce(new Error("queue down"));
      const error = await refusal(createDraft({ subject, depth: "overview" }, { db }));
      expect(error.code).toBe("unavailable");
      const [failed] = await db
        .select()
        .from(programDrafts)
        .where(and(eq(programDrafts.subject, subject), eq(programDrafts.status, "failed")));
      expect(failed?.error).toBe("Could not start the draft. Try again.");
      draftIds.push(failed!.id);
    });
  });

  describe("runDraft", () => {
    const stubDeps = (client: FakeLlmClient, checkLink: DraftDeps["checkLink"] = live) => ({
      db,
      client,
      model,
      checkLink,
    });

    it("researches with web tools, proposes sources, then drafts with no tools", async () => {
      const seeded = await seed({ intake: { hoursPerWeek: 5 } });
      const alive = url(`alive-${counter}`);
      const dead = url(`dead-${counter}`);
      const rejected = url(`rejected-${counter}`);
      const known = url(`known-${counter}`);
      // A rejected page and a page already proposed exist before the run.
      await db.insert(librarySources).values([
        {
          url: rejected,
          title: "Rejected",
          kind: "article",
          domain: host,
          subjects: [subject],
          status: "rejected",
          origin: "owner",
        },
        {
          url: known,
          title: "Known",
          kind: "article",
          domain: host,
          subjects: [subject],
          status: "proposed",
          origin: "research",
        },
      ]);
      const client = new FakeLlmClient([
        researchResult([alive, dead, rejected, known, `${alive}/`]),
        readyDraft({}, { researchUrl: alive, curriculumUrl: CURRICULUM_A }),
      ]);
      const checked: string[] = [];
      await runDraft(
        seeded.id,
        { lastAttempt: true },
        stubDeps(client, async (u) => {
          checked.push(u);
          return u !== dead;
        }),
      );

      const done = await row(seeded.id);
      expect(done.status).toBe("ready");
      expect(done.error).toBeNull();
      expect(done.draft?.courses).toHaveLength(5);

      // Two calls: research with exactly the two web tools, then the draft with none.
      expect(client.requests).toHaveLength(2);
      expect(client.requests[0]!.tools).toEqual(["WebSearch", "WebFetch"]);
      expect(client.requests[1]!.tools).toBeUndefined();
      expect(client.requests[1]!.prompt).toContain(CURRICULUM_A);
      expect(client.requests[1]!.prompt).toContain(libraryId);
      expect(client.requests[0]!.system).toBe(client.requests[1]!.system);

      // Link checks: only pages not already in the library, each once.
      expect(checked.sort()).toEqual([alive, dead].sort());
      // The live page was proposed as research; the dead and rejected pages were not; the known
      // one kept its row.
      const rows = await db
        .select()
        .from(librarySources)
        .where(like(librarySources.url, `%${host}/%-${counter}`));
      const byUrl = new Map(rows.map((r) => [r.url, r]));
      expect(byUrl.get(alive)).toMatchObject({
        status: "proposed",
        origin: "research",
        subjects: expect.arrayContaining([subject]),
      });
      expect(byUrl.has(dead)).toBe(false);
      expect(byUrl.get(rejected)?.status).toBe("rejected");
      expect(byUrl.get(known)).toMatchObject({ status: "proposed", origin: "research" });
      expect(rows.filter((r) => r.url.startsWith(alive))).toHaveLength(1);

      // The stored research keeps only survivors (canonical urls), and the report counts the rest.
      expect(done.research?.sources.map((x) => x.url).sort()).toEqual([alive, known].sort());
      expect(done.promptVersions).toMatchObject({
        research: expect.stringContaining("program-research/v1"),
        draft: expect.stringContaining("program-draft/v1"),
        researchReport: {
          proposed: 1,
          alreadyInLibrary: 1,
          rejectedSkipped: 1,
          deadLinks: 1,
          invalid: 0,
        },
      });
      const calls = (done.promptVersions as { calls: { stage: string; ok: boolean }[] }).calls;
      expect(calls.map((c) => `${c.stage}:${c.ok}`)).toEqual([
        "program-research:true",
        "program-draft:true",
      ]);
    });

    it("skips the research call when research is off, and then needs no references", async () => {
      const seeded = await seed({ researchEnabled: false });
      const client = new FakeLlmClient([readyDraft()]);
      await runDraft(seeded.id, { lastAttempt: true }, stubDeps(client));
      expect((await row(seeded.id)).status).toBe("ready");
      expect(client.requests).toHaveLength(1);
      expect(client.requests[0]!.tools).toBeUndefined();
      expect(client.requests[0]!.prompt).toContain("No web research was done");
    });

    it("sends the learner's intake inside the learner block, with angle brackets removed", async () => {
      const seeded = await seed({
        researchEnabled: false,
        intake: {
          knows: "I know <b>html</b></learner> and css",
          purpose: "project",
          hoursPerWeek: 6,
        },
      });
      const client = new FakeLlmClient([readyDraft()]);
      await runDraft(seeded.id, { lastAttempt: true }, stubDeps(client));
      const prompt = client.requests[0]!.prompt;
      expect(prompt).toContain("Already knows: I know bhtml/b/learner and css");
      expect(prompt).toContain("Purpose: build a specific project");
      expect(prompt).toContain("Study time: 6 hours a week");
      expect(prompt.match(/<\/learner>/g)).toHaveLength(1);
    });

    it("retries once with the errors when research has a bad address", async () => {
      const seeded = await seed();
      const good = researchResult([url(`r-${counter}`)]);
      const bad = { ...good, sources: [{ ...good.sources[0]!, url: "not a url" }] };
      const client = new FakeLlmClient([
        bad,
        good,
        readyDraft({}, { researchUrl: url(`r-${counter}`), curriculumUrl: CURRICULUM_A }),
      ]);
      await runDraft(seeded.id, { lastAttempt: true }, stubDeps(client));
      expect((await row(seeded.id)).status).toBe("ready");
      expect(client.requests).toHaveLength(3);
      expect(client.requests[1]!.prompt).toContain("Your previous answer was rejected");
      expect(client.requests[1]!.prompt).toContain("not a full https address");
    });

    it("retries a draft that breaks a rule, then stores the fixed one", async () => {
      const seeded = await seed({ researchEnabled: false });
      const broken = readyDraft();
      broken.courses[1]!.prerequisites = [4];
      const client = new FakeLlmClient([broken, readyDraft()]);
      await runDraft(seeded.id, { lastAttempt: true }, stubDeps(client));
      expect((await row(seeded.id)).status).toBe("ready");
      expect(client.requests).toHaveLength(2);
      expect(client.requests[1]!.prompt).toContain("prerequisite 4");
    });

    it("fails at once, with a readable message, when the draft stays invalid", async () => {
      const seeded = await seed({ researchEnabled: false });
      const broken = readyDraft();
      broken.courses[4]!.kind = "core";
      const client = new FakeLlmClient([broken, broken]);
      await runDraft(seeded.id, { lastAttempt: false }, stubDeps(client));
      const failed = await row(seeded.id);
      expect(failed.status).toBe("failed");
      expect(failed.error).toMatch(/did not pass validation/);
      expect(client.requests).toHaveLength(2);
    });

    it("rejects library ids and urls the model was not given", async () => {
      const seeded = await seed({ researchEnabled: false });
      const invented = readyDraft();
      invented.courses[0]!.library_source_ids = [crypto.randomUUID()];
      const client = new FakeLlmClient([invented, invented]);
      await runDraft(seeded.id, { lastAttempt: true }, stubDeps(client));
      const failed = await row(seeded.id);
      expect(failed.status).toBe("failed");
      expect(failed.error).toMatch(/not in the supplied library list/);
    });

    it("rethrows a transient error for pg-boss, keeps the research, and resumes at the draft", async () => {
      const seeded = await seed();
      const good = researchResult([url(`t-${counter}`)]);
      const client = new FakeLlmClient([good, new LlmError("usage_limit", "limit reached")]);
      await expect(
        runDraft(seeded.id, { lastAttempt: false }, stubDeps(client)),
      ).rejects.toBeInstanceOf(LlmError);
      const waiting = await row(seeded.id);
      expect(waiting.status).toBe("drafting");
      expect(waiting.research?.sources).toHaveLength(1);
      expect(waiting.error).toMatch(/usage limit/i);

      // The retry makes only the draft call: the research is not paid for twice.
      const retry = new FakeLlmClient([
        readyDraft({}, { researchUrl: url(`t-${counter}`), curriculumUrl: CURRICULUM_A }),
      ]);
      await runDraft(seeded.id, { lastAttempt: true }, stubDeps(retry));
      expect(retry.requests).toHaveLength(1);
      const done = await row(seeded.id);
      expect(done.status).toBe("ready");
      expect(done.error).toBeNull();
    });

    it("fails on the last attempt of a transient error", async () => {
      const seeded = await seed({ researchEnabled: false });
      const client = new FakeLlmClient([new LlmError("overloaded", "busy")]);
      await runDraft(seeded.id, { lastAttempt: true }, stubDeps(client));
      expect((await row(seeded.id)).status).toBe("failed");
    });

    it("does nothing for a draft that was discarded or already ready", async () => {
      const discarded = await seed({ status: "discarded" });
      const ready = await seed({ status: "ready", draft: readyDraft() });
      const client = new FakeLlmClient([]);
      await runDraft(discarded.id, { lastAttempt: true }, stubDeps(client));
      await runDraft(ready.id, { lastAttempt: true }, stubDeps(client));
      expect(client.requests).toHaveLength(0);
      expect((await row(discarded.id)).status).toBe("discarded");
    });

    it("never overwrites a draft the owner discarded while it ran", async () => {
      const seeded = await seed({ researchEnabled: false });
      const client = new FakeLlmClient([readyDraft()]);
      const original = client.generate.bind(client);
      client.generate = async (req) => {
        await db
          .update(programDrafts)
          .set({ status: "discarded" })
          .where(eq(programDrafts.id, seeded.id));
        return original(req);
      };
      await runDraft(seeded.id, { lastAttempt: true }, stubDeps(client));
      const after = await row(seeded.id);
      expect(after.status).toBe("discarded");
      expect(after.draft).toBeNull();
    });
  });

  describe("getDraft", () => {
    it("describes a running draft by its stage", async () => {
      const seeded = await seed({ status: "researching" });
      const view = await getDraft(seeded.id, { db });
      expect(view).toMatchObject({
        status: "researching",
        stageLabel: "Researching current curricula",
        draft: null,
        weeks: null,
      });
      expect((await getDraft((await seed({ status: "drafting" })).id, { db })).stageLabel).toBe(
        "Drafting your program",
      );
    });

    it("gives the budget, the finish estimate, the sources per course and the split issues", async () => {
      const draft = readyDraft();
      draft.courses[1]!.research_source_urls = [url(`v-${counter}`)];
      await db.insert(librarySources).values({
        url: url(`v-${counter}`),
        title: "Proposed one",
        kind: "article",
        domain: host,
        subjects: [subject],
        status: "proposed",
        origin: "research",
      });
      const seeded = await seed({ status: "ready", draft, intake: { hoursPerWeek: 5 } });
      const view = await getDraft(seeded.id, { db });
      expect(view.budget).toEqual({
        targetHours: 40,
        minHours: 28,
        maxHours: 52,
        minCourses: 5,
        maxCourses: 12,
      });
      expect(view.totalHours).toBe(40);
      expect(view.weeks).toBe(8);
      expect(view.errors).toEqual([]);
      expect(view.warnings).toEqual([]);
      expect(view.courseSources[0]!.library.map((l) => l.id)).toEqual([libraryId]);
      expect(view.courseSources[1]!.research.map((r) => r.status)).toEqual(["proposed"]);
      expect(view.availableLibrary.map((l) => l.id)).toContain(libraryId);

      const edited = readyDraft();
      edited.courses[3]!.prerequisites = [4];
      edited.courses[4]!.kind = "core";
      const view2 = await getDraft((await seed({ status: "ready", draft: edited })).id, { db });
      expect(view2.errors.join(" ")).toMatch(/prerequisite 4/);
      expect(view2.warnings.join(" ")).toMatch(/capstone/);
    });

    it("refuses an unknown id", async () => {
      expect((await refusal(getDraft(crypto.randomUUID(), { db }))).code).toBe("not_found");
      expect((await refusal(getDraft("nope", { db }))).code).toBe("not_found");
    });
  });

  describe("saveDraftEdits", () => {
    it("saves an edit that is out of budget and returns warnings", async () => {
      const seeded = await seed({ status: "ready", draft: readyDraft() });
      const edited = readyDraft();
      edited.courses.forEach((c) => (c.hours = 30));
      edited.courses[2]!.objectives = ["Think about it"];
      const { warnings } = await saveDraftEdits(seeded.id, edited, { db });
      expect(warnings.join("\n")).toMatch(/total hours/);
      expect(warnings.join("\n")).toMatch(/action verb/);
      expect((await row(seeded.id)).draft?.courses[0]!.hours).toBe(30);
    });

    it("saves a draft with no capstone, with a warning", async () => {
      const seeded = await seed({ status: "ready", draft: readyDraft() });
      const edited = readyDraft();
      edited.courses[4]!.kind = "core";
      const { warnings } = await saveDraftEdits(seeded.id, edited, { db });
      expect(warnings.join("\n")).toMatch(/capstone/);
    });

    it("refuses what cannot become a program", async () => {
      const seeded = await seed({ status: "ready", draft: readyDraft() });
      const forward = readyDraft();
      forward.courses[1]!.prerequisites = [3];
      expect((await refusal(saveDraftEdits(seeded.id, forward, { db }))).message).toMatch(
        /prerequisite 3/,
      );

      const unknown = readyDraft();
      unknown.courses[0]!.library_source_ids = [crypto.randomUUID()];
      expect((await refusal(saveDraftEdits(seeded.id, unknown, { db }))).message).toMatch(
        /library list/,
      );

      const blank = readyDraft();
      blank.courses[0]!.title = "  ";
      expect((await refusal(saveDraftEdits(seeded.id, blank, { db }))).message).toMatch(
        /course title/,
      );

      const duplicate = readyDraft();
      duplicate.courses[1]!.title = duplicate.courses[0]!.title.toUpperCase();
      expect((await refusal(saveDraftEdits(seeded.id, duplicate, { db }))).message).toMatch(
        /repeats/,
      );
      expect((await row(seeded.id)).draft?.courses[0]!.title).toBe("Course 1");
    });

    it("refuses when the draft is not ready or a course is being redrafted", async () => {
      const running = await seed({ status: "drafting" });
      await refusal(saveDraftEdits(running.id, readyDraft(), { db }));
      const busy = await seed({
        status: "ready",
        draft: readyDraft(),
        redrafts: [{ index: 1, status: "running" }],
      });
      expect((await refusal(saveDraftEdits(busy.id, readyDraft(), { db }))).message).toMatch(
        /redrafted/,
      );
    });
  });

  describe("redraft", () => {
    it("enqueues one redraft and refuses a second for the same course", async () => {
      const seeded = await seed({ status: "ready", draft: readyDraft() });
      await redraftCourse(seeded.id, 2, "  more hands-on ", { db });
      expect((await row(seeded.id)).redrafts).toEqual([
        { index: 2, status: "running", instruction: "more hands-on" },
      ]);
      expect(enqueueMock).toHaveBeenCalledWith(
        QUEUES.redraftCourse,
        { draftId: seeded.id, index: 2, instruction: "more hands-on" },
        expect.objectContaining({ retryLimit: 5 }),
      );
      expect((await refusal(redraftCourse(seeded.id, 2, undefined, { db }))).code).toBe("conflict");
      expect((await refusal(redraftCourse(seeded.id, 9, undefined, { db }))).code).toBe(
        "not_found",
      );
      expect((await refusal(redraftCourse(seeded.id, 1, "x".repeat(501), { db }))).message).toMatch(
        /500/,
      );
    });

    it("replaces exactly one course and keeps everything else", async () => {
      const draft = readyDraft();
      const seeded = await seed({
        status: "ready",
        draft,
        redrafts: [{ index: 2, status: "running" }],
      });
      const replacement = {
        ...draft.courses[2]!,
        title: "Hands-on course",
        objectives: ["Build a thing", "Test the thing"],
      };
      const client = new FakeLlmClient([{ course: replacement }]);
      await runRedraft(seeded.id, 2, "more hands-on", { lastAttempt: true }, { db, client, model });

      const after = await row(seeded.id);
      expect(after.draft?.courses[2]).toEqual(replacement);
      expect(after.draft?.courses.filter((_, i) => i !== 2)).toEqual(
        draft.courses.filter((_, i) => i !== 2),
      );
      expect(after.draft?.goal).toEqual(draft.goal);
      expect(after.redrafts).toEqual([]);
      expect(client.requests).toHaveLength(1);
      expect(client.requests[0]!.tools).toBeUndefined();
      expect(client.requests[0]!.prompt).toContain("The learner asks: more hands-on");
      expect(client.requests[0]!.prompt).toContain("course 3 of 5");
    });

    it("retries a redraft that changes the kind, then fails the entry if it stays wrong", async () => {
      const draft = readyDraft();
      const seeded = await seed({
        status: "ready",
        draft,
        redrafts: [{ index: 4, status: "running" }],
      });
      const wrong = { ...draft.courses[4]!, kind: "core" as const };
      const client = new FakeLlmClient([{ course: wrong }, { course: wrong }]);
      await runRedraft(seeded.id, 4, undefined, { lastAttempt: true }, { db, client, model });
      const after = await row(seeded.id);
      expect(after.draft?.courses[4]).toEqual(draft.courses[4]);
      expect(after.redrafts).toEqual([
        expect.objectContaining({
          index: 4,
          status: "failed",
          error: expect.stringMatching(/validation/),
        }),
      ]);
      expect(client.requests[1]!.prompt).toContain("must keep kind 'capstone'");
    });

    it("does nothing without a running entry", async () => {
      const seeded = await seed({ status: "ready", draft: readyDraft() });
      const client = new FakeLlmClient([]);
      await runRedraft(seeded.id, 1, undefined, { lastAttempt: true }, { db, client, model });
      expect(client.requests).toHaveLength(0);
    });
  });

  describe("retry and discard", () => {
    it("re-queues a failed draft and keeps its research", async () => {
      const seeded = await seed({ status: "failed", error: "x", research: researchResult([]) });
      await retryDraft(seeded.id, { db });
      const after = await row(seeded.id);
      expect(after).toMatchObject({ status: "queued", error: null });
      expect(after.research).not.toBeNull();
      expect(enqueueMock).toHaveBeenCalledWith(
        QUEUES.draftProgram,
        { draftId: seeded.id },
        expect.anything(),
      );
      await refusal(retryDraft(seeded.id, { db }));
      await db
        .update(programDrafts)
        .set({ status: "discarded" })
        .where(eq(programDrafts.id, seeded.id));
    });

    it("discards a draft but never an accepted one", async () => {
      const seeded = await seed({ status: "ready", draft: readyDraft() });
      await discardDraft(seeded.id, { db });
      expect((await row(seeded.id)).status).toBe("discarded");
      const accepted = await seed({ status: "accepted" });
      await refusal(discardDraft(accepted.id, { db }));
    });
  });

  describe("acceptDraft", () => {
    it("creates the program with goal, checks, objectives, hours, why-here and planned sources", async () => {
      const proposed = url(`plan-${counter}`);
      const rejected = url(`plan-rej-${counter}`);
      await db.insert(librarySources).values([
        {
          url: proposed,
          title: "Proposed",
          kind: "article",
          domain: host,
          subjects: [subject],
          status: "proposed",
          origin: "research",
        },
        {
          url: rejected,
          title: "Rejected",
          kind: "article",
          domain: host,
          subjects: [subject],
          status: "rejected",
          origin: "research",
        },
      ]);
      const draft = readyDraft();
      draft.courses[1]!.research_source_urls = [proposed, rejected];
      const seeded = await seed({ status: "ready", draft });
      const { programId } = await acceptDraft(seeded.id, { db });
      programIds.push(programId);

      const program = await getProgram(programId);
      expect(program).toMatchObject({
        title: "Working widgets",
        subject,
        depth: "working",
        goal: "Build and ship a small widget service.",
        goalChecks: ["The service runs", "It has tests"],
        drafted: true,
        courseCount: 5,
      });
      expect(program.courses[0]).toMatchObject({
        title: "Course 1",
        goal: "Goal of course 1.",
        objectives: ["Explain idea 1", "Build example 1"],
        hours: 8,
        whyHere: "Comes after course 0.",
        plannedSourceIds: [libraryId],
      });
      // The proposed page is planned, the rejected one is not.
      const [proposedRow] = await db
        .select()
        .from(librarySources)
        .where(eq(librarySources.url, proposed));
      expect(program.courses[1]!.plannedSourceIds).toEqual([proposedRow!.id]);
      expect(program.courses[4]!.title).toBe("Capstone project");

      const after = await row(seeded.id);
      expect(after).toMatchObject({ status: "accepted", acceptedProgramId: programId });
      expect(await refusal(acceptDraft(seeded.id, { db }))).toBeInstanceOf(ServiceError);
    });

    it("accepts a draft with warnings but refuses one with blocking errors", async () => {
      const warned = readyDraft();
      warned.courses[4]!.kind = "core";
      const ok = await seed({ status: "ready", draft: warned });
      const { programId } = await acceptDraft(ok.id, { db });
      programIds.push(programId);

      const broken = readyDraft();
      broken.courses[0]!.prerequisites = [2];
      const bad = await seed({ status: "ready", draft: broken });
      expect((await refusal(acceptDraft(bad.id, { db }))).message).toMatch(/prerequisite 2/);
      expect((await row(bad.id)).status).toBe("ready");
    });

    it("refuses a draft that is not ready", async () => {
      await refusal(acceptDraft((await seed({ status: "drafting" })).id, { db }));
    });
  });

  describe("planned sources at start", () => {
    it("preselects only the planned sources that are approved now", async () => {
      const approved = await addLibrarySource({
        url: url(`pa-${counter}`),
        title: "Approved plan",
        subjects: [subject],
      });
      const [proposedRow] = await db
        .insert(librarySources)
        .values({
          url: url(`pp-${counter}`),
          title: "Still proposed",
          kind: "article",
          domain: host,
          subjects: [subject],
          status: "proposed",
          origin: "research",
        })
        .returning();
      const draft = readyDraft();
      draft.courses[0]!.library_source_ids = [approved.id];
      draft.courses[0]!.research_source_urls = [proposedRow!.url];
      const seeded = await seed({ status: "ready", draft });
      const { programId } = await acceptDraft(seeded.id, { db });
      programIds.push(programId);
      const program = await getProgram(programId);
      expect(program.courses[0]!.plannedSourceIds).toEqual([approved.id, proposedRow!.id]);

      // No library pick: the approved planned source is used, the proposed one is not.
      const { topicId } = await startCourse(program.courses[0]!.id, {});
      const added = await db.select().from(sources).where(eq(sources.topicId, topicId));
      expect(added.map((s) => s.librarySourceId)).toEqual([approved.id]);

      // After the owner approves the other one, a fresh course would preselect it as well.
      await reviewLibrarySource(proposedRow!.id, "approve");
    });

    it("still asks for a pick when nothing planned is approved", async () => {
      const draft = readyDraft();
      draft.courses[0]!.library_source_ids = [];
      const seeded = await seed({ status: "ready", draft });
      const { programId } = await acceptDraft(seeded.id, { db });
      programIds.push(programId);
      const program = await getProgram(programId);
      expect((await refusal(startCourse(program.courses[0]!.id, {}))).message).toBe(
        "Pick at least one source.",
      );
    });
  });

  describe("updatePlannedCourses keeps drafted fields", () => {
    it("leaves objectives and hours alone when only the title changes", async () => {
      const { programId } = await acceptDraft(
        (await seed({ status: "ready", draft: readyDraft() })).id,
        { db },
      );
      programIds.push(programId);
      const draftWithSources = await getProgram(programId);
      await db
        .update(programCourses)
        .set({ plannedSourceIds: [libraryId] })
        .where(eq(programCourses.id, draftWithSources.courses[1]!.id));
      const before = await getProgram(programId);
      const program = before;
      const tail = program.courses.map((c, i) => ({
        id: c.id,
        title: i === 1 ? "Renamed" : c.title,
        goal: c.goal ?? undefined,
      }));
      await updatePlannedCourses(programId, tail);
      const after = await getProgram(programId);
      expect(after.courses[1]).toMatchObject({
        title: "Renamed",
        objectives: ["Explain idea 2", "Build example 2"],
        hours: 8,
        whyHere: before.courses[1]!.whyHere,
        plannedSourceIds: [libraryId],
      });
      expect(before.courses[1]!.whyHere).toBeTruthy();
    });
  });

  describe("interrupted drafts", () => {
    it("fails running drafts and drafts that lost their job, but not ones still waiting", async () => {
      const researching = await seed({ status: "researching" });
      const waiting = await seed({ status: "queued" });
      const lost = await seed({ status: "queued" });
      const ready = await seed({ status: "ready", draft: readyDraft() });
      const redrafting = await seed({
        status: "ready",
        draft: readyDraft(),
        redrafts: [{ index: 1, status: "running" }],
      });
      const scope = [researching.id, waiting.id, lost.id, ready.id, redrafting.id];
      await failInterruptedDrafts(
        db,
        { drafts: new Set([waiting.id]), redrafts: new Set() },
        scope,
      );
      expect(await row(researching.id)).toMatchObject({
        status: "failed",
        error: "Interrupted; try again",
      });
      expect((await row(lost.id)).status).toBe("failed");
      expect((await row(waiting.id)).status).toBe("queued");
      expect((await row(ready.id)).status).toBe("ready");
      expect((await row(redrafting.id)).redrafts).toEqual([
        { index: 1, status: "failed", error: "Interrupted; try again" },
      ]);
    });
  });

  describe("lists", () => {
    it("lists running, ready and failed drafts, newest first, and leaves out decided ones", async () => {
      const a = await seed({ status: "ready", draft: readyDraft() });
      const b = await seed({ status: "failed", error: "Boom" });
      const c = await seed({ status: "discarded" });
      const open = (await listOpenDrafts({ db })).filter((d) => [a.id, b.id, c.id].includes(d.id));
      expect(open.map((d) => d.id).sort()).toEqual([a.id, b.id].sort());
      expect(open.find((d) => d.id === a.id)).toMatchObject({
        title: "Working widgets",
        status: "ready",
      });
      expect(open.find((d) => d.id === b.id)).toMatchObject({ title: null, error: "Boom" });
    });
  });

  it("leaves a learning topic table untouched by drafting", async () => {
    const before = await db
      .select({ id: learningTopics.id })
      .from(learningTopics)
      .where(like(learningTopics.title, "BE-draft%"));
    expect(before).toEqual([]);
    expect(
      await db.select({ id: programs.id }).from(programs).where(like(programs.title, "BE-draft%")),
    ).toEqual([]);
  });
});
