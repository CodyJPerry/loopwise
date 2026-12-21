// Program drafts and plan checks in the Learn "Being built" strip and in Today's plan input, against
// real Postgres. The development database is shared, so assertions look only at this run's rows
// (a per-run subject). Nothing calls a model. Skipped when Postgres is down.
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: vi.fn().mockResolvedValue(undefined),
}));

import { db, pool } from "@/server/db/client";
import { programDrafts } from "@/server/db/schema";
import { getLearnHub } from "@/server/services/learn";
import { getTodayPlanInput } from "@/server/services/today";
import { validDraft } from "./helpers/drafts";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[learn-today-drafts.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const subject = `be-${run}`;
const ids: string[] = [];

async function seed(
  status: "queued" | "researching" | "drafting" | "ready" | "failed" | "discarded",
) {
  const [row] = await db
    .insert(programDrafts)
    .values({
      subject,
      depth: "working",
      intake: {},
      status,
      ...(status === "ready" ? { draft: validDraft() } : {}),
      ...(status === "failed" ? { error: "Claude is busy" } : {}),
    })
    .returning();
  ids.push(row!.id);
  return row!.id;
}

describe.skipIf(!dbUp)("drafts in Learn and Today", () => {
  afterAll(async () => {
    if (ids.length) await db.delete(programDrafts).where(inArray(programDrafts.id, ids));
    const left = await db.select().from(programDrafts).where(eq(programDrafts.subject, subject));
    expect(left).toEqual([]);
    await pool.end();
  });

  it("lists running, ready and failed drafts in Being built, and leaves out discarded ones", async () => {
    const researching = await seed("researching");
    const ready = await seed("ready");
    const failed = await seed("failed");
    const discarded = await seed("discarded");
    const { building } = await getLearnHub();
    const mine = new Map(
      building.filter((b) => b.draftId && ids.includes(b.draftId)).map((b) => [b.draftId!, b]),
    );

    expect(mine.has(discarded)).toBe(false);
    for (const item of mine.values()) expect(item.topicId).toBeUndefined();
    expect(mine.get(researching)).toMatchObject({
      kind: "draft",
      draftId: researching,
      href: `/programs/drafts/${researching}`,
      phase: "generating",
      detail: "Researching current curricula",
      title: `${subject.replace(/-/g, " ")} program`,
    });
    expect(mine.get(ready)).toMatchObject({
      kind: "draft",
      phase: "ready-to-generate",
      detail: "Program draft: ready to review",
      title: "Working widgets",
    });
    expect(mine.get(failed)).toMatchObject({ phase: "needs-attention", detail: "Claude is busy" });
  });

  it("gives Today only the ready drafts", async () => {
    const ready = await seed("ready");
    const drafting = await seed("drafting");
    const input = await getTodayPlanInput();
    const mine = input.drafts.filter((d) => d.subject === subject);
    expect(mine.map((d) => d.draftId)).toContain(ready);
    expect(mine.map((d) => d.draftId)).not.toContain(drafting);
    expect(mine.find((d) => d.draftId === ready)).toEqual({
      draftId: ready,
      subject,
      title: "Working widgets",
    });
    expect(Array.isArray(input.replans)).toBe(true);
  });
});
