// Service layer: study guides.
// One generated guide per module: what the assessment will cover, key terms with source
// definitions, question kinds to expect and passages to read. Generated lazily the first time an
// open (or mastered) module is viewed.
import type { StudyGuide } from "contracts";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, type Db } from "@/server/db/client";
import { concepts, moduleConcepts, pathModules, studyGuides } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { enqueueStudyGuideGeneration } from "@/server/jobs/generation-jobs";
import { citationLookup, type ArtifactStatus, type Citation } from "./generation";
import { requireModuleUnlocked } from "./module-progress";

export type StudyGuideView = {
  overview: string;
  concepts: { slug: string; name: string; canExplain: string[]; canDo: string[] }[];
  keyTerms: {
    term: string;
    definition: string;
    conceptSlug: string;
    conceptName: string;
    citations: Citation[];
    beyondSource: boolean;
  }[];
  expect: { kind: StudyGuide["expect"][number]["kind"]; description: string }[];
  read: { citation: Citation | null; label: string; why: string }[];
};

export type StudyGuideState = {
  moduleId: string;
  /** null when no guide has been requested for this module yet. */
  status: ArtifactStatus | null;
  error: string | null;
  guide: StudyGuideView | null;
};

export type StudyGuideDeps = {
  db: Db;
  enqueue: (moduleId: string) => Promise<unknown>;
};

const defaultDeps = (): StudyGuideDeps => ({ db: defaultDb, enqueue: enqueueStudyGuideGeneration });

function requireModuleId(moduleId: string): void {
  if (!z.uuid().safeParse(moduleId).success) {
    throw new ServiceError("That module does not exist.", "not_found");
  }
}

async function requireModule(db: Db, moduleId: string): Promise<void> {
  requireModuleId(moduleId);
  const [row] = await db
    .select({ id: pathModules.id })
    .from(pathModules)
    .where(eq(pathModules.id, moduleId));
  if (!row) throw new ServiceError("That module does not exist.", "not_found");
}

/**
 * Queues the module's study guide unless it is ready or already generating; a failed guide is
 * retried. Safe to call on every module page view. Locked modules are refused.
 */
export async function ensureStudyGuide(
  moduleId: string,
  deps: StudyGuideDeps = defaultDeps(),
): Promise<{ status: ArtifactStatus }> {
  const { db } = deps;
  await requireModule(db, moduleId);
  await requireModuleUnlocked(moduleId, db);

  // Claim the work atomically: insert a new row, or flip a failed one back to generating.
  // A ready or generating row is left alone (no row returned), so concurrent views queue once.
  const claimed = await db
    .insert(studyGuides)
    .values({ moduleId, status: "generating", error: null })
    .onConflictDoUpdate({
      target: studyGuides.moduleId,
      set: { status: "generating", error: null },
      setWhere: eq(studyGuides.status, "failed"),
    })
    .returning({ status: studyGuides.status });

  if (claimed.length === 0) {
    const [current] = await db
      .select({ status: studyGuides.status })
      .from(studyGuides)
      .where(eq(studyGuides.moduleId, moduleId));
    return { status: current?.status ?? "generating" };
  }

  try {
    await deps.enqueue(moduleId);
  } catch (error) {
    console.error("[study-guides] could not enqueue generate-study-guide:", error);
    await db
      .update(studyGuides)
      .set({
        status: "failed",
        error:
          "The background worker is not reachable. Check that the app is running with pnpm dev.",
      })
      .where(and(eq(studyGuides.moduleId, moduleId), eq(studyGuides.status, "generating")));
    throw new ServiceError(
      "The background worker is not reachable, so the study guide could not be queued. Check that the app is running with pnpm dev.",
      "unavailable",
    );
  }
  return { status: "generating" };
}

/** The guide with citations resolved to { chunkId, sourceId, position, label } for the reader. */
export async function getStudyGuide(
  moduleId: string,
  db: Db = defaultDb,
): Promise<StudyGuideState> {
  requireModuleId(moduleId);
  await requireModuleUnlocked(moduleId, db);
  const [row] = await db.select().from(studyGuides).where(eq(studyGuides.moduleId, moduleId));
  if (!row) return { moduleId, status: null, error: null, guide: null };
  if (row.status !== "ready" || !row.guide) {
    return { moduleId, status: row.status, error: row.error, guide: null };
  }
  return {
    moduleId,
    status: row.status,
    error: null,
    guide: await toView(db, moduleId, row.guide as unknown as StudyGuide),
  };
}

async function toView(db: Db, moduleId: string, guide: StudyGuide): Promise<StudyGuideView> {
  const chunkIds = [
    ...guide.key_terms.flatMap((t) => t.anchors.map((a) => a.chunk_id)),
    ...guide.read.map((r) => r.anchor.chunk_id),
  ];
  const slugs = [
    ...new Set([...guide.concepts.map((c) => c.slug), ...guide.key_terms.map((t) => t.concept)]),
  ];
  const [lookup, conceptRows] = await Promise.all([
    citationLookup(db, chunkIds),
    slugs.length
      ? db
          .select({ slug: concepts.slug, name: concepts.name })
          .from(moduleConcepts)
          .innerJoin(concepts, eq(concepts.id, moduleConcepts.conceptId))
          .where(and(eq(moduleConcepts.moduleId, moduleId), inArray(concepts.slug, slugs)))
      : Promise.resolve([]),
  ]);
  const nameOf = new Map(conceptRows.map((c) => [c.slug, c.name]));
  const toCitation = (chunkId: string): Citation | null => {
    const found = lookup.get(chunkId);
    return found ? { chunkId, ...found } : null;
  };

  return {
    overview: guide.overview,
    concepts: guide.concepts.map((c) => ({
      slug: c.slug,
      name: nameOf.get(c.slug) ?? c.slug,
      canExplain: c.can_explain,
      canDo: c.can_do,
    })),
    keyTerms: guide.key_terms.map((t) => ({
      term: t.term,
      definition: t.definition,
      conceptSlug: t.concept,
      conceptName: nameOf.get(t.concept) ?? t.concept,
      citations: t.anchors.map((a) => toCitation(a.chunk_id)).filter((c) => c !== null),
      beyondSource: t.beyond_source ?? false,
    })),
    expect: guide.expect.map((e) => ({ kind: e.kind, description: e.description })),
    read: guide.read.map((r) => ({
      citation: toCitation(r.anchor.chunk_id),
      label: r.anchor.label,
      why: r.why,
    })),
  };
}
