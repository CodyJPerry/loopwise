// The lessons stage through the real job processor: Postgres, a fake LlmClient. Valid output is
// stored with anchors as chunk uuids and module_lessons ready; invalid output gets the one retry;
// invalid twice ends failed with a readable error; a job for ready lessons makes no call. The
// lessons call shares the system prompt and envelope schema with the quiz stage byte for byte,
// and the quiz prompt carries the lesson outline in the user message.
// Skipped (with a reason) when Postgres is unreachable.
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "@/server/db/client";
import { learningTopics, lessons, moduleLessons } from "@/server/db/schema";
import { lessonCodeNote } from "@/server/generation/module-stages";
import { NO_LESSONS_OUTLINE } from "@/server/generation/module-context";
import { runQuiz } from "@/server/generation/stages";
import { processLessonsJob } from "@/server/services/generation";
import type { LessonPayload } from "@/server/services/lessons";
import { FakeLlmClient } from "./helpers/fake-llm";
import { reply, seedTopicWithQuiz } from "./helpers/seed-topic";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[lessons-generation.test] Postgres is not reachable; skipping.");
}

const lesson = (title: string, slugs: string[], sections: unknown[]) => ({
  title,
  concept_slugs: slugs,
  objectives: [`explain ${slugs[0]}`, `spot ${slugs[0]} in code`],
  estimated_minutes: 6,
  sections,
  clear_on: [
    `${slugs[0]} is about where a name is looked up`,
    `${slugs[0]} is decided by the code's layout`,
  ],
});

const section = (heading: string, anchors: string[], beyond = false) => ({
  heading,
  body_markdown: `Some teaching about ${heading}.\n\n\`\`\`javascript\nconst x = 1;\nconsole.log(x);\n\`\`\``,
  anchors,
  beyond_source: beyond,
});

const VALID = {
  lessons: {
    lessons: [
      lesson(
        "Scope basics",
        ["lexical-scope"],
        [section("Where names live", ["c1"]), section("A wider view of scope", [], true)],
      ),
      lesson("What a closure keeps", ["closure"], [section("Keeping a variable", ["c2", "c3"])]),
    ],
  },
};

/** Misses the closure concept and cites an unknown chunk. */
const INVALID = {
  lessons: {
    lessons: [
      lesson("Scope basics", ["lexical-scope"], [section("Where names live", ["c99"])]),
      lesson("More scope", ["lexical-scope"], [section("Nested blocks", [])]),
    ],
  },
};

const info = { lastAttempt: true };

describe.skipIf(!dbUp)("lessons stage (real Postgres, fake client)", () => {
  let seed: Awaited<ReturnType<typeof seedTopicWithQuiz>>;
  const moduleId = () => seed.module1;
  const deps = (replies: unknown[]) => ({
    db,
    client: new FakeLlmClient(replies),
    model: "fake-model",
  });
  const lessonRow = async () =>
    (await db.select().from(moduleLessons).where(eq(moduleLessons.moduleId, moduleId())))[0];

  beforeAll(async () => {
    seed = await seedTopicWithQuiz(db, "Lessons generation fixture");
  });

  beforeEach(async () => {
    // What ensureLessons does before queueing: a fresh row in status generating.
    await db.delete(moduleLessons).where(eq(moduleLessons.moduleId, moduleId()));
    await db.delete(lessons).where(eq(lessons.moduleId, moduleId()));
    await db.insert(moduleLessons).values({ moduleId: moduleId(), status: "generating" });
  });

  afterAll(async () => {
    if (seed) await db.delete(learningTopics).where(eq(learningTopics.id, seed.topicId));
    await pool.end();
  });

  it("stores valid lessons in order, with anchors as chunk uuids, and marks them ready", async () => {
    const d = deps([VALID]);
    await processLessonsJob(moduleId(), info, d);

    const row = await lessonRow();
    expect(row).toMatchObject({
      status: "ready",
      error: null,
      promptVersion: "system/v3+lessons/v2",
    });

    const rows = await db
      .select()
      .from(lessons)
      .where(eq(lessons.moduleId, moduleId()))
      .orderBy(asc(lessons.position));
    expect(rows.map((r) => [r.position, r.title])).toEqual([
      [1, "Scope basics"],
      [2, "What a closure keeps"],
    ]);
    const chunkUuid = (shortId: string) => seed.chunks[Number(shortId.slice(1)) - 1]!.id;
    const first = rows[0]!.payload as unknown as LessonPayload;
    expect(first.sections.map((s) => [s.anchors, s.beyond_source])).toEqual([
      [[chunkUuid("c1")], false],
      [[], true],
    ]);
    expect(first.concept_slugs).toEqual(["lexical-scope"]);
    expect(first.estimated_minutes).toBe(6);
    expect((rows[1]!.payload as unknown as LessonPayload).sections[0]!.anchors).toEqual([
      chunkUuid("c2"),
      chunkUuid("c3"),
    ]);

    // The prompt: the lessons task, this topic's code note and the module's concepts.
    const request = d.client.requests[0]!;
    expect(request.prompt).toContain("# Task: lessons for one module");
    expect(request.prompt).toContain("This topic has no code language.");
    expect(request.prompt).toContain("lexical-scope");
  });

  it("shares the system prompt and envelope schema with the quiz stage, and the quiz sees the outline", async () => {
    const lessonsCall = deps([VALID]);
    await processLessonsJob(moduleId(), info, lessonsCall);
    const quizCall = deps([reply("quiz-module-1.json")]);
    await runQuiz(moduleId(), quizCall);

    const a = lessonsCall.client.requests[0]!;
    const b = quizCall.client.requests[0]!;
    expect(a.system).toBe(b.system);
    expect(JSON.stringify(a.schema)).toBe(JSON.stringify(b.schema));
    expect(Object.keys((a.schema as { properties: object }).properties)).toContain("lessons");

    // The outline goes in the user message only.
    expect(b.prompt).toContain("Lesson 1: Scope basics (concepts: lexical-scope)");
    expect(b.prompt).toContain("- Be sure you're clear on: lexical-scope is about where a name");
    expect(b.prompt).toContain("- Sections written beyond the source: A wider view of scope");
    expect(b.system).not.toContain("Scope basics");
    expect(b.prompt).not.toContain(NO_LESSONS_OUTLINE);
  });

  it("retries invalid lessons once with the errors, then stores the valid ones", async () => {
    const d = deps([INVALID, VALID]);
    await processLessonsJob(moduleId(), info, d);
    expect((await lessonRow())?.status).toBe("ready");
    const retry = d.client.requests[1]!.prompt;
    expect(retry).toContain("no lesson teaches these module concepts: closure");
    expect(retry).toContain("cites unknown chunk c99");
    expect(retry).toContain("has no citation; cite the chunk it is based on, or set beyond_source");
  });

  it("ends failed with a readable error when the retry is invalid too", async () => {
    await processLessonsJob(moduleId(), info, deps([INVALID, INVALID]));
    const row = await lessonRow();
    expect(row?.status).toBe("failed");
    expect(row?.error).toMatch(
      /^Claude's lessons did not pass validation after a retry: .*no lesson teaches these module concepts: closure/,
    );
    expect(await db.select().from(lessons).where(eq(lessons.moduleId, moduleId()))).toHaveLength(0);
  });

  it("makes no call for lessons that are already ready or failed", async () => {
    for (const status of ["ready", "failed"] as const) {
      await db.update(moduleLessons).set({ status }).where(eq(moduleLessons.moduleId, moduleId()));
      const d = deps([]);
      await processLessonsJob(moduleId(), info, d);
      expect(d.client.requests).toHaveLength(0);
      expect((await lessonRow())?.status).toBe(status);
    }
  });

  it("tells code topics which language to write examples in", () => {
    expect(lessonCodeNote("python")).toBe(
      "This topic's code language is Python. Write code examples in Python and tag their fenced blocks `python`.",
    );
  });
});
