// Starting a companion section: the topic, its one outline source, optional library extras, the
// lock rules, and what ingestion makes of the outline (one chunk per lesson). Real Postgres, a
// stubbed job queue, no network and no model calls. Skipped when Postgres is down.
import { asc, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));

import { db, pool } from "@/server/db/client";
import {
  generations,
  learningTopics,
  librarySources,
  programCourses,
  programLessons,
  sourceChunks,
  sources,
} from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { ingestSource } from "@/server/ingest/pipeline";
import { QUEUES } from "@/server/jobs/queues";
import { createCompanionProgram, setSectionWatched } from "@/server/services/companion";
import { addLibrarySource } from "@/server/services/library";
import {
  CourseStartedPartiallyError,
  createProgram,
  deleteProgram,
  getProgram,
  startCourse,
} from "@/server/services/programs";
import { deleteTopic } from "@/server/services/topics";
import { FIXTURE_COUNTS, syntheticOutline } from "./helpers/companion";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[companion-start.test] Postgres is not reachable; skipping integration tests.");
}

const run = crypto.randomUUID().slice(0, 8);
const host = `be-start-${run}.example.com`;
let counter = 0;
const programIds: string[] = [];

async function newCompanion() {
  counter += 1;
  const { programId } = await createCompanionProgram({
    outline: syntheticOutline(`be-start-${run}-${counter}`),
  });
  programIds.push(programId);
  return getProgram(programId);
}

async function refusal(promise: Promise<unknown>): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected the call to be refused");
}

const sourcesOf = (topicId: string) =>
  db.select().from(sources).where(eq(sources.topicId, topicId)).orderBy(asc(sources.createdAt));

describe.skipIf(!dbUp)("starting a companion section", () => {
  beforeEach(() => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    // Started sections own ordinary topics, which deleteProgram keeps: delete them too.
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
    await db.delete(librarySources).where(like(librarySources.url, `%${host}%`));
    await pool.end();
  });

  it("needs no library pick and creates the topic with one outline source", async () => {
    const program = await newCompanion();
    const section = program.courses[0]!;
    await setSectionWatched(section.id, true);

    const { topicId } = await startCourse(section.id, {});
    const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
    expect(topic).toMatchObject({ title: "First Steps", depth: "learn", generationStatus: "idle" });

    const rows = await sourcesOf(topicId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "text",
      origin: "paste",
      title: "Course outline: First Steps",
      status: "pending",
      meta: { companion: { programId: program.id, courseId: section.id, kind: "outline" } },
    });

    const content = rows[0]!.content!;
    expect(content).toContain("# Widget Basics, v1");
    expect(content).toContain("Course: ");
    expect(content).toContain("by Pat Example (https://master.dev/courses/");
    expect(content).toContain("Section 1 of 3.");
    expect(content).toContain("## Lesson 1: Hello Widgets (5 min)");
    expect(content).toContain("## Lesson 2: Making a Widget (5 min)");
    expect(content).toContain("Pat introduces what a widget is and why it matters.");
  });

  it("queues ingestion only: no generation job, no generation rows", async () => {
    const program = await newCompanion();
    await setSectionWatched(program.courses[0]!.id, true);
    const { topicId } = await startCourse(program.courses[0]!.id, {});

    expect(enqueueMock.mock.calls.map((call) => call[0])).toEqual([QUEUES.ingestSource]);
    expect(await db.select().from(generations).where(eq(generations.topicId, topicId))).toEqual([]);
    const after = await getProgram(program.id);
    expect(after.courses[0]!.state).toBe("in-progress");
  });

  it("writes a description-less lesson as 'No description given.'", async () => {
    const program = await newCompanion();
    await setSectionWatched(program.courses[0]!.id, true);
    await startCourse(program.courses[0]!.id, {});
    await setSectionWatched(program.courses[1]!.id, true);
    const { topicId } = await startCourse(program.courses[1]!.id, {});
    const [outline] = await sourcesOf(topicId);
    expect(outline!.content).toMatch(
      /## Lesson 2: Testing Widgets \(15 min\)\n\nNo description given\./,
    );
    expect(outline!.content).toContain("Section 2 of 3.");
  });

  it("adds picked library sources as extras next to the outline", async () => {
    const program = await newCompanion();
    await setSectionWatched(program.courses[0]!.id, true);
    const entry = await addLibrarySource({
      url: `https://${host}/extra`,
      title: `BE-${run} extra`,
      subjects: [`zz${run}`],
    });
    const { topicId } = await startCourse(program.courses[0]!.id, { librarySourceIds: [entry.id] });
    const rows = await sourcesOf(topicId);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.origin).sort()).toEqual(["paste", "url"]);
    expect(rows.find((r) => r.origin === "url")?.librarySourceId).toBe(entry.id);
  });

  it("is refused while lessons are unwatched or the section before is not started", async () => {
    const program = await newCompanion();
    const [one, two] = program.courses;
    expect((await refusal(startCourse(one!.id, {}))).message).toBe(
      "Watch the 2 remaining lessons in this section first.",
    );
    await setSectionWatched(two!.id, true);
    expect((await refusal(startCourse(two!.id, {}))).message).toBe(
      "Start Section 1: First Steps first.",
    );
    expect((await getProgram(program.id)).courses.map((c) => c.topicId)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("opens the next section once the one before is started, not completed", async () => {
    const program = await newCompanion();
    await setSectionWatched(program.courses[0]!.id, true);
    await setSectionWatched(program.courses[1]!.id, true);
    await startCourse(program.courses[0]!.id, {});
    const next = await getProgram(program.id);
    expect(next.courses[1]).toMatchObject({ state: "ready", reasons: [] });
    await startCourse(program.courses[1]!.id, {});
  });

  it("does not take a started section back when a watched mark is cleared", async () => {
    const program = await newCompanion();
    await setSectionWatched(program.courses[0]!.id, true);
    await startCourse(program.courses[0]!.id, {});
    await setSectionWatched(program.courses[0]!.id, false);
    expect((await getProgram(program.id)).courses[0]!.state).toBe("in-progress");
  });

  it("refuses a second start of the same section", async () => {
    const program = await newCompanion();
    await setSectionWatched(program.courses[0]!.id, true);
    await startCourse(program.courses[0]!.id, {});
    expect((await refusal(startCourse(program.courses[0]!.id, {}))).message).toBe(
      "This course has already started.",
    );
  });

  it("reports a partial start when the outline cannot be queued, keeping the topic", async () => {
    const program = await newCompanion();
    await setSectionWatched(program.courses[0]!.id, true);
    enqueueMock.mockRejectedValueOnce(new Error("queue down"));
    const error = await startCourse(program.courses[0]!.id, {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CourseStartedPartiallyError);
    const { topicId } = error as CourseStartedPartiallyError;
    expect((await getProgram(program.id)).courses[0]!.topicId).toBe(topicId);
  });

  it("still requires a library pick for an ordinary course", async () => {
    const { programId } = await createProgram({
      title: `BE-${run} ordinary`,
      subject: `zz${run}`,
      depth: "working",
      courses: [{ title: "One" }],
    });
    programIds.push(programId);
    const [course] = (await getProgram(programId)).courses;
    expect((await refusal(startCourse(course!.id, {}))).message).toBe("Pick at least one source.");
  });

  describe("ingesting the outline", () => {
    it("makes one chunk for the course line and one per lesson, anchored by lesson heading", async () => {
      const program = await newCompanion();
      await setSectionWatched(program.courses[1]!.id, true);
      await setSectionWatched(program.courses[0]!.id, true);
      await startCourse(program.courses[0]!.id, {});
      const { topicId } = await startCourse(program.courses[1]!.id, {});
      const [source] = await sourcesOf(topicId);

      const result = await ingestSource(source!.id);
      expect(result).toEqual({ status: "ready", chunkCount: 1 + FIXTURE_COUNTS.perSection[1] });

      const chunks = await db
        .select()
        .from(sourceChunks)
        .where(eq(sourceChunks.sourceId, source!.id))
        .orderBy(asc(sourceChunks.position));
      expect(chunks.map((c) => c.anchorLabel).slice(1)).toEqual([
        "Lesson 1: Composing Widgets",
        "Lesson 2: Testing Widgets",
        "Lesson 3: Packaging Widgets",
      ]);
      expect(chunks.every((c) => c.anchorKind === "heading")).toBe(true);
      expect(chunks[1]!.text).toContain("Combine small widgets into larger ones.");
      expect(chunks[1]!.text).not.toContain("Testing Widgets");
    });

    it("keeps the topic's own title: the provisional-title rename does not apply", async () => {
      const program = await newCompanion();
      await setSectionWatched(program.courses[0]!.id, true);
      const { topicId } = await startCourse(program.courses[0]!.id, {});
      const [source] = await sourcesOf(topicId);
      await ingestSource(source!.id);
      const [topic] = await db.select().from(learningTopics).where(eq(learningTopics.id, topicId));
      expect(topic!.title).toBe("First Steps");
    });
  });

  it("keeps its lessons and marks after a section is started", async () => {
    const program = await newCompanion();
    await setSectionWatched(program.courses[0]!.id, true);
    await startCourse(program.courses[0]!.id, {});
    const rows = await db
      .select()
      .from(programLessons)
      .where(
        inArray(
          programLessons.courseId,
          program.courses.map((c) => c.id),
        ),
      );
    expect(rows).toHaveLength(FIXTURE_COUNTS.lessons);
  });
});
