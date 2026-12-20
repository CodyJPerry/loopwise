// The program form actions against real Postgres: how rows from the editor reach the service.
// next/cache and next/navigation are stubbed (redirect throws, as in Next). Skipped without Postgres.
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

import { IDLE } from "@/lib/action-state";
import { db, pool } from "@/server/db/client";
import { programs } from "@/server/db/schema";
import { createProgramAction, updatePlannedCoursesAction } from "@/server/actions/programs";
import { getProgram } from "@/server/services/programs";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[programs-actions.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const createdIds: string[] = [];

function form(fields: [string, string][]): FormData {
  const data = new FormData();
  for (const [key, value] of fields) data.append(key, value);
  return data;
}

async function createViaAction(titles: string[]): Promise<string> {
  const data = form([
    ["title", `Action program ${run}`],
    ["subject", `act${run}`],
    ["depth", "working"],
    ...titles.map((t): [string, string] => ["courseTitle", `${t} ${run}`]),
    ...titles.map((): [string, string] => ["courseGoal", ""]),
  ]);
  const error = await createProgramAction(IDLE, data).catch((e: Error) => e);
  expect(error).toBeInstanceOf(Error);
  const programId = (error as Error).message.replace("redirect:/programs/", "");
  createdIds.push(programId);
  return programId;
}

describe.skipIf(!dbUp)("program actions", () => {
  afterAll(async () => {
    for (const id of createdIds) await db.delete(programs).where(eq(programs.id, id));
    await pool.end();
  });

  it("drops a blank row with no id but keeps one that has an id, so its blank title fails", async () => {
    const programId = await createViaAction(["One", "Two"]);
    const [one, two] = (await getProgram(programId)).courses;

    // A blank row with no id is an empty editor row and is ignored.
    const ok = await updatePlannedCoursesAction(
      IDLE,
      form([
        ["programId", programId],
        ["courseId", one!.id],
        ["courseTitle", one!.title],
        ["courseGoal", ""],
        ["courseId", ""],
        ["courseTitle", ""],
        ["courseGoal", ""],
      ]),
    );
    expect(ok.status).toBe("success");
    expect((await getProgram(programId)).courseCount).toBe(1);

    // A blanked title on a row that has an id reaches the service and fails under courses.
    const blanked = await updatePlannedCoursesAction(
      IDLE,
      form([
        ["programId", programId],
        ["courseId", one!.id],
        ["courseTitle", "   "],
        ["courseGoal", ""],
      ]),
    );
    expect(blanked).toEqual({
      status: "error",
      message: "Check the highlighted fields.",
      fieldErrors: { courses: "Give every course a title." },
    });
    expect((await getProgram(programId)).courses[0]!.title).toBe(one!.title);
    expect(two).toBeDefined();
  });

  it("create drops fully blank rows", async () => {
    const programId = await createViaAction(["Only"]);
    expect((await getProgram(programId)).courseCount).toBe(1);
  });
});
