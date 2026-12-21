// Lessons and the reading gate against real Postgres. The job queue is a spy and the lessons are
// inserted by hand (generation is a separate task), so nothing here needs the worker or a model.
// Fixtures are deleted afterwards. Skipped when Postgres is unreachable.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import {
  concepts,
  learningTopics,
  lessonReads,
  lessons,
  moduleLessons,
  pathModules,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { getLearningPath } from "@/server/services/generation";
import {
  ensureLessons,
  getLesson,
  getLessons,
  getReadingGate,
  markLessonRead,
  requireLessonsRead,
  retryLessons,
  type LessonPayload,
  type LessonsDeps,
} from "@/server/services/lessons";
import { seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[lessons-service.test] Postgres is not reachable; skipping integration tests.");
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

const missing = () => crypto.randomUUID();

describe.skipIf(!dbUp)("lessons and the reading gate", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let other: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  let module2: string;
  const enqueued: string[] = [];
  const deps = (): LessonsDeps => ({
    db,
    enqueue: async (moduleId) => {
      enqueued.push(moduleId);
    },
  });

  const payload = (title: string, anchors: string[], slugs = ["lexical-scope"]): LessonPayload => ({
    concept_slugs: slugs,
    objectives: [`what ${title} is`, "how to use it"],
    estimated_minutes: 8,
    sections: [
      { heading: "Sourced", body_markdown: "Text with `code`.", anchors, beyond_source: false },
      {
        heading: "General",
        body_markdown: "From general knowledge.",
        anchors: [],
        beyond_source: true,
      },
    ],
    clear_on: ["One thing", "Another thing"],
  });

  /** Writes ready lessons the way the generation job will: rows, then the status row. */
  async function writeLessons(moduleId: string, titles: string[], anchors: string[] = []) {
    await db
      .insert(moduleLessons)
      .values({ moduleId, status: "ready" })
      .onConflictDoUpdate({
        target: moduleLessons.moduleId,
        set: { status: "ready", error: null },
      });
    const rows = await db
      .insert(lessons)
      .values(
        titles.map((title, index) => ({
          moduleId,
          position: index + 1,
          title,
          payload: payload(title, anchors) as unknown as Record<string, unknown>,
        })),
      )
      .returning({ id: lessons.id, position: lessons.position });
    return rows.sort((a, b) => a.position - b.position).map((r) => r.id);
  }

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Lessons fixture A", { lessons: false });
    other = await seedTopicWithQuiz(db, "Lessons fixture B", { lessons: false });
    module2 = (await getLearningPath(seed.topicId)).modules[1]!.id;
  });

  afterAll(async () => {
    // Sequential, each in its own try, so one failed delete cannot strand the other fixture.
    const failures: unknown[] = [];
    for (const s of [seed, other]) {
      if (!s) continue;
      try {
        await db.delete(learningTopics).where(eq(learningTopics.id, s.topicId));
      } catch (error) {
        failures.push(error);
      }
    }
    await pool.end();
    if (failures.length > 0) throw failures[0];
  });

  // ── Before anything exists ────────────────────────────────────────────────

  it("reports no lessons yet, with a closed gate", async () => {
    const state = await getLessons(seed.module1, db);
    expect(state).toEqual({
      moduleId: seed.module1,
      status: "none",
      error: null,
      lessons: [],
      gate: { open: false, reasons: ["Lessons have not been written yet."] },
    });
    expect((await rejection(requireLessonsRead(seed.module1, db))).code).toBe("conflict");
  });

  it("reports not_found for a bad or unknown id everywhere", async () => {
    for (const id of ["nope", missing()]) {
      for (const call of [
        () => ensureLessons(id, deps()),
        () => getLessons(id, db),
        () => getReadingGate(id, db),
        () => getLesson(id, 1, db),
        () => retryLessons(id, deps()),
        () => requireLessonsRead(id, db),
        () => markLessonRead(id, { db }),
      ]) {
        expect((await rejection(call())).code).toBe("not_found");
      }
    }
    expect((await rejection(markLessonRead(missing(), { db }))).message).toBe(
      "That lesson does not exist.",
    );
  });

  // ── ensureLessons ─────────────────────────────────────────────────────────

  it("refuses a locked module and queues nothing", async () => {
    enqueued.length = 0;
    const error = await rejection(ensureLessons(module2, deps()));
    expect(error.message).toContain('Pass the "What a closure is" assessment first');
    expect(enqueued).toHaveLength(0);
    expect(
      await db.select().from(moduleLessons).where(eq(moduleLessons.moduleId, module2)),
    ).toHaveLength(0);
  });

  it("queues once however many times the module is viewed", async () => {
    enqueued.length = 0;
    const [a, b, c] = await Promise.all([
      ensureLessons(seed.module1, deps()),
      ensureLessons(seed.module1, deps()),
      ensureLessons(seed.module1, deps()),
    ]);
    expect(enqueued).toEqual([seed.module1]);
    for (const state of [a, b, c]) {
      expect(state.status).toBe("generating");
      expect(state.gate).toEqual({ open: false, reasons: ["Lessons are being written."] });
    }
    await ensureLessons(seed.module1, deps());
    expect(enqueued).toHaveLength(1);
  });

  it("marks the row failed and says so when the job cannot be queued", async () => {
    const broken: LessonsDeps = {
      db,
      enqueue: async () => {
        throw new Error("boss down");
      },
    };
    const error = await rejection(ensureLessons(other.module1, broken));
    expect(error.code).toBe("unavailable");
    expect(error.message).toMatch(/background worker is not reachable/);
    const state = await getLessons(other.module1, db);
    expect(state.status).toBe("failed");
    expect(state.error).toMatch(/not reachable/);
    expect(state.gate).toEqual({
      open: false,
      reasons: ["Lessons could not be written. Try again."],
    });
  });

  // ── retryLessons ──────────────────────────────────────────────────────────

  it("retries only from failed, and only once", async () => {
    // Currently generating (seed) and ready (module with lessons) both refuse.
    expect((await rejection(retryLessons(seed.module1, deps()))).code).toBe("conflict");

    enqueued.length = 0;
    const state = await retryLessons(other.module1, deps());
    expect(state.status).toBe("generating");
    expect(state.error).toBeNull();
    expect(enqueued).toEqual([other.module1]);
    // A second press while generating is refused and queues nothing more.
    expect((await rejection(retryLessons(other.module1, deps()))).code).toBe("conflict");
    expect(enqueued).toHaveLength(1);

    await db
      .update(moduleLessons)
      .set({ status: "ready" })
      .where(eq(moduleLessons.moduleId, other.module1));
    expect((await rejection(retryLessons(other.module1, deps()))).code).toBe("conflict");
  });

  it("fails again, visibly, when a retry cannot be queued", async () => {
    await db
      .update(moduleLessons)
      .set({ status: "failed", error: "x" })
      .where(eq(moduleLessons.moduleId, other.module1));
    const broken: LessonsDeps = {
      db,
      enqueue: async () => {
        throw new Error("boss down");
      },
    };
    expect((await rejection(retryLessons(other.module1, broken))).code).toBe("unavailable");
    expect((await getLessons(other.module1, db)).status).toBe("failed");
    // Leave the fixture ready for the exemption test below.
  });

  // ── Reading ───────────────────────────────────────────────────────────────

  let ids: string[];

  it("lists ready lessons in order, unread, with concept names and the count in the gate", async () => {
    ids = await writeLessons(
      seed.module1,
      ["First lesson", "Second lesson", "Third lesson"],
      [seed.chunks[0]!.id, seed.chunks[1]!.id],
    );
    const state = await getLessons(seed.module1, db);
    expect(state.status).toBe("ready");
    expect(state.lessons.map((l) => [l.position, l.title, l.minutes, l.read])).toEqual([
      [1, "First lesson", 2, false],
      [2, "Second lesson", 2, false],
      [3, "Third lesson", 2, false],
    ]);
    expect(state.lessons[0]!.conceptNames).toEqual(["Lexical scope"]);
    expect(state.gate).toEqual({ open: false, reasons: ["Read 3 more lessons first."] });
    expect((await rejection(requireLessonsRead(seed.module1, db))).message).toBe(
      "Read 3 more lessons first.",
    );
  });

  it("returns one lesson with markdown sections, resolved citations and neighbours", async () => {
    const middle = await getLesson(seed.module1, 2, db);
    expect(middle).toMatchObject({
      id: ids[1],
      position: 2,
      title: "Second lesson",
      count: 3,
      prev: { position: 1, title: "First lesson" },
      next: { position: 3, title: "Third lesson" },
      objectives: ["what Second lesson is", "how to use it"],
      clearOn: ["One thing", "Another thing"],
      read: false,
    });
    expect(middle.sections).toHaveLength(2);
    expect(middle.sections[0]).toMatchObject({
      heading: "Sourced",
      markdown: "Text with `code`.",
      beyondSource: false,
    });
    expect(middle.sections[0]!.citations.map((c) => c.chunkId)).toEqual([
      seed.chunks[0]!.id,
      seed.chunks[1]!.id,
    ]);
    expect(middle.sections[0]!.citations[0]).toMatchObject({
      sourceId: seed.sourceId,
      position: 0,
    });
    expect(middle.sections[1]).toMatchObject({ beyondSource: true, citations: [] });
    expect(middle.sections[0]).not.toHaveProperty("html");

    expect((await getLesson(seed.module1, 1, db)).prev).toBeNull();
    expect((await getLesson(seed.module1, 3, db)).next).toBeNull();
    for (const position of [0, 4, -1, 1.5]) {
      expect((await rejection(getLesson(seed.module1, position, db))).code).toBe("not_found");
    }
  });

  it("marks a lesson read idempotently, keeping the first read time", async () => {
    const first = await markLessonRead(ids[0]!, {
      db,
      clock: () => new Date("2026-12-10T10:00:00Z"),
    });
    expect(first).toEqual({ next: 2, allRead: false });
    const again = await markLessonRead(ids[0]!, {
      db,
      clock: () => new Date("2026-12-11T10:00:00Z"),
    });
    expect(again).toEqual({ next: 2, allRead: false });
    const reads = await db.select().from(lessonReads).where(eq(lessonReads.lessonId, ids[0]!));
    expect(reads).toHaveLength(1);
    expect(reads[0]!.readAt.toISOString()).toBe("2026-12-10T10:00:00.000Z");
    expect((await getLesson(seed.module1, 1, db)).read).toBe(true);
    expect((await getLessons(seed.module1, db)).gate.reasons).toEqual([
      "Read 2 more lessons first.",
    ]);
  });

  it("closes the gate until the last lesson is read, then opens it", async () => {
    // Out of order is fine: only the count matters.
    expect(await markLessonRead(ids[2]!, { db })).toEqual({ next: null, allRead: false });
    expect((await getLessons(seed.module1, db)).gate.reasons).toEqual([
      "Read 1 more lesson first.",
    ]);
    await expect(requireLessonsRead(seed.module1, db)).rejects.toThrow("Read 1 more lesson first.");

    expect(await markLessonRead(ids[1]!, { db })).toEqual({ next: 3, allRead: true });
    expect((await getLessons(seed.module1, db)).gate).toEqual({ open: true, reasons: [] });
    await expect(requireLessonsRead(seed.module1, db)).resolves.toBeUndefined();
    await expect(getReadingGate(seed.module1, db)).resolves.toEqual({ open: true, reasons: [] });
  });

  it("refuses to read a lesson of a locked module", async () => {
    const [locked] = await db
      .insert(lessons)
      .values({
        moduleId: module2,
        position: 1,
        title: "Locked lesson",
        payload: payload("Locked lesson", []) as unknown as Record<string, unknown>,
      })
      .returning({ id: lessons.id });
    await db.insert(moduleLessons).values({ moduleId: module2, status: "ready" });
    const error = await rejection(markLessonRead(locked!.id, { db }));
    expect(error.message).toContain('Pass the "What a closure is" assessment first');
    expect(
      await db.select().from(lessonReads).where(eq(lessonReads.lessonId, locked!.id)),
    ).toHaveLength(0);
    expect((await rejection(getLesson(module2, 1, db))).message).toContain("Pass the");
    expect((await rejection(retryLessons(module2, deps()))).message).toContain("Pass the");
  });

  // ── Exemption and generation states ───────────────────────────────────────

  it("never re-locks a mastered module, whatever the lessons say", async () => {
    // other.module1 has lessons in a failed or generating state and none read.
    await db
      .update(moduleLessons)
      .set({ status: "failed", error: "x" })
      .where(eq(moduleLessons.moduleId, other.module1));
    expect((await getLessons(other.module1, db)).gate.open).toBe(false);

    await db
      .update(pathModules)
      .set({ masteredAt: new Date("2026-12-09T10:00:00Z") })
      .where(eq(pathModules.id, other.module1));
    expect((await getLessons(other.module1, db)).gate).toEqual({ open: true, reasons: [] });
    await expect(requireLessonsRead(other.module1, db)).resolves.toBeUndefined();

    // Even a module that never had lessons requested.
    await db.delete(moduleLessons).where(eq(moduleLessons.moduleId, other.module1));
    expect((await getLessons(other.module1, db)).status).toBe("none");
    await expect(requireLessonsRead(other.module1, db)).resolves.toBeUndefined();
  });

  it("does not list lessons while generation is running or failed", async () => {
    await db
      .update(moduleLessons)
      .set({ status: "generating" })
      .where(eq(moduleLessons.moduleId, seed.module1));
    const generating = await getLessons(seed.module1, db);
    expect(generating.lessons).toEqual([]);
    expect(generating.gate.open).toBe(false);
    await db
      .update(moduleLessons)
      .set({ status: "failed", error: "The lessons did not validate." })
      .where(eq(moduleLessons.moduleId, seed.module1));
    const failed = await getLessons(seed.module1, db);
    expect(failed).toMatchObject({
      status: "failed",
      error: "The lessons did not validate.",
      lessons: [],
    });
    await db
      .update(moduleLessons)
      .set({ status: "ready", error: null })
      .where(eq(moduleLessons.moduleId, seed.module1));
  });

  it("removes lessons and reads when the module's topic is deleted", async () => {
    const doomed = await seedTopicWithQuiz(db, "Lessons fixture C", { lessons: false });
    try {
      const [id] = await writeLessons(doomed.module1, ["Doomed"]);
      await markLessonRead(id!, { db });
      await db.delete(learningTopics).where(eq(learningTopics.id, doomed.topicId));
      expect(await db.select().from(lessons).where(eq(lessons.id, id!))).toHaveLength(0);
      expect(await db.select().from(lessonReads).where(eq(lessonReads.lessonId, id!))).toHaveLength(
        0,
      );
      expect(
        await db.select().from(concepts).where(eq(concepts.topicId, doomed.topicId)),
      ).toHaveLength(0);
    } finally {
      await db.delete(learningTopics).where(eq(learningTopics.id, doomed.topicId));
    }
  });
});
