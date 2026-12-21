// Test helper: give a module ready lessons that are all read, so the reading gate is open.
// Gated services (quiz, practice, code, assessment) refuse a module with unread lessons, and most
// fixtures are about what happens after reading. Mastered modules do not need this.
import type { Db } from "@/server/db/client";
import { lessonReads, lessons, moduleLessons } from "@/server/db/schema";
import { eq } from "drizzle-orm";
import type { LessonPayload } from "@/server/services/lessons";

// The payload every fixture lesson gets; tests derive expected minutes from it with lessonMinutes.
export const FIXTURE_LESSON_PAYLOAD: LessonPayload = {
  concept_slugs: [],
  objectives: ["a", "b"],
  estimated_minutes: 5,
  sections: [{ heading: "H", body_markdown: "Body", anchors: [], beyond_source: true }],
  clear_on: ["x", "y"],
};

export async function insertLessons(
  db: Db,
  moduleId: string,
  options: { count?: number; read?: boolean } = {},
): Promise<string[]> {
  const { count = 1, read = true } = options;
  await db
    .insert(moduleLessons)
    .values({ moduleId, status: "ready" })
    .onConflictDoUpdate({ target: moduleLessons.moduleId, set: { status: "ready", error: null } });
  const payload = FIXTURE_LESSON_PAYLOAD;
  const rows = await db
    .insert(lessons)
    .values(
      Array.from({ length: count }, (_, index) => ({
        moduleId,
        position: index + 1,
        title: `Fixture lesson ${index + 1}`,
        payload: payload as unknown as Record<string, unknown>,
      })),
    )
    .returning({ id: lessons.id, position: lessons.position });
  const ids = rows.sort((a, b) => a.position - b.position).map((r) => r.id);
  if (read) await db.insert(lessonReads).values(ids.map((lessonId) => ({ lessonId })));
  return ids;
}

export async function markAllLessonsRead(db: Db, moduleId: string): Promise<void> {
  const rows = await db
    .select({ id: lessons.id })
    .from(lessons)
    .where(eq(lessons.moduleId, moduleId));
  if (rows.length > 0) {
    await db
      .insert(lessonReads)
      .values(rows.map((r) => ({ lessonId: r.id })))
      .onConflictDoNothing();
  }
}
