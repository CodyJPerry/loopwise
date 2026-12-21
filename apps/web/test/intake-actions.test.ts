// The Learn add box's server actions: success redirects to the new topic, failure returns an
// ActionState and leaves no topic behind. Real Postgres, stubbed queue, cache and redirect.
// Skipped when Postgres is down.
import { eq, like } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/jobs/boss", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/jobs/boss")>()),
  enqueue: enqueueMock,
}));
const revalidateMock = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: revalidateMock }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { redirectTo: to });
  },
}));

import { IDLE, type ActionState } from "@/lib/action-state";
import { db, pool } from "@/server/db/client";
import { learningTopics } from "@/server/db/schema";
import {
  startFromLinkAction,
  startFromPasteAction,
  startFromSubjectAction,
} from "@/server/actions/intake";
import { PLAYLIST_NOTICE } from "@/lib/intake";

let dbUp = false;
try {
  await pool.query("select 1");
  dbUp = true;
} catch {
  console.warn("[intake-actions.test] Postgres is not reachable; skipping.");
}

const run = crypto.randomUUID().slice(0, 8);
const tag = `BE-${run}`;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

/** Runs an action; returns its redirect target, or the ActionState it returned. */
async function outcome(promise: Promise<ActionState>): Promise<string | ActionState> {
  try {
    return await promise;
  } catch (error) {
    const target = (error as { redirectTo?: string }).redirectTo;
    if (!target) throw error;
    return target;
  }
}

describe.skipIf(!dbUp)("intake actions", () => {
  beforeEach(() => {
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
    revalidateMock.mockReset();
  });

  afterAll(async () => {
    await db.delete(learningTopics).where(like(learningTopics.title, `%${run}%`));
    await pool.end();
  });

  it("redirects to the new topic and revalidates Learn and Today", async () => {
    const to = await outcome(
      startFromPasteAction(IDLE, form({ text: `${tag} notes\nBody.`, depth: "learn" })),
    );
    const [topic] = await db
      .select()
      .from(learningTopics)
      .where(eq(learningTopics.title, `${tag} notes`));
    expect(to).toBe(`/topics/${topic!.id}`);
    expect(revalidateMock.mock.calls.map((c) => c[0])).toEqual(["/learn", "/"]);
  });

  it("starts a subject with no source", async () => {
    const to = await outcome(
      startFromSubjectAction(IDLE, form({ subject: `${tag} subject`, depth: "skim" })),
    );
    expect(to).toMatch(/^\/topics\/[0-9a-f-]{36}$/);
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("returns a field error for a missing depth and creates nothing", async () => {
    const state = await outcome(
      startFromLinkAction(IDLE, form({ url: "https://example.com/a", title: `${tag} nodepth` })),
    );
    expect(state).toMatchObject({ status: "error", fieldErrors: { depth: expect.any(String) } });
    expect(
      await db
        .select()
        .from(learningTopics)
        .where(eq(learningTopics.title, `${tag} nodepth`)),
    ).toEqual([]);
  });

  it("returns the playlist notice as the error message", async () => {
    const state = await outcome(
      startFromLinkAction(
        IDLE,
        form({ url: "https://www.youtube.com/playlist?list=PLabc", depth: "learn" }),
      ),
    );
    expect(state).toEqual({ status: "error", message: PLAYLIST_NOTICE });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("returns an error and no topic when the queue is down", async () => {
    enqueueMock.mockRejectedValueOnce(new Error("queue down"));
    const state = (await outcome(
      startFromLinkAction(
        IDLE,
        form({ url: `https://be-${run}.example.com/a`, title: `${tag} offline`, depth: "learn" }),
      ),
    )) as ActionState;
    expect(state.status).toBe("error");
    expect(
      await db
        .select()
        .from(learningTopics)
        .where(eq(learningTopics.title, `${tag} offline`)),
    ).toEqual([]);
  });
});
