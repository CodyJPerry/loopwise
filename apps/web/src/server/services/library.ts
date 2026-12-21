// Service layer: the source library. Sources the owner trusts, each tagged with subjects.
//
// A library row is a reference: adding it to a topic goes through `addUrlSource`, so fetching,
// the network guard, chunking and citations are exactly what a pasted link gets. The row only
// records where the copy came from (`sources.library_source_id`). The library never fetches pages
// and never calls a model; titles are entered by the owner or come from a starter pack.
//
// Review states: the owner's own adds are approved at once; starter pack imports are proposed and
// wait for approval; rejected entries stay so no later import proposes them again; archived
// entries are hidden but keep their topic links. Only approved entries reach pickers, the subject
// list and Start a topic.
import { and, asc, eq, ilike, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import javascriptPack from "../../../data/starter-packs/javascript.json";
import { canonicalLibraryUrl, libraryUrlInfo } from "@/lib/library-url";
import { starterPackSchema, type StarterPack, NOTE_MAX, TITLE_MAX } from "@/lib/starter-pack";
import {
  MAX_SUBJECTS,
  SUBJECT_MAX_LENGTH,
  normalizeSubject,
  normalizeSubjects,
  subjectsMatch,
} from "@/lib/subjects";
import { db } from "@/server/db/client";
import { librarySources, sources } from "@/server/db/schema";
import { ServiceError } from "@/server/errors";
import { addUrlSource } from "@/server/services/sources";
import { createTopic, getTopic, type TopicInput } from "@/server/services/topics";

// ─── Types ───────────────────────────────────────────────────────────────────

export type LibraryStatus = "proposed" | "approved" | "rejected" | "archived";
export type LibraryOrigin = "owner" | "starter_pack" | "research";
export type LibraryEntry = {
  id: string;
  url: string;
  title: string;
  kind: "article" | "youtube" | "pdf";
  domain: string;
  subjects: string[];
  note: string | null;
  status: LibraryStatus;
  origin: LibraryOrigin;
  /** Distinct topics that have a source linked to this entry. */
  usedInTopics: number;
  createdAt: Date;
  reviewedAt: Date | null;
};

/** Thrown by `startTopicFromLibrary` when the topic exists but a source could not be queued. */
export class TopicPartiallyCreatedError extends ServiceError {
  constructor(
    message: string,
    readonly topicId: string,
  ) {
    super(message, "unavailable");
    this.name = "TopicPartiallyCreatedError";
  }
}

const MAX_PICK = 50;
const NOT_WEB_SOURCE = "Only web sources can be saved to the library for now.";
const BAD_URL = "Enter a full web address starting with http:// or https://.";

// ─── Validation ──────────────────────────────────────────────────────────────

const idSchema = z.uuid();

function requireId(id: string, what: string): string {
  if (!idSchema.safeParse(id).success)
    throw new ServiceError(`That ${what} does not exist.`, "not_found");
  return id;
}

function requireIds(ids: string[], what: string): string[] {
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new ServiceError(`Pick at least one ${what}.`);
  if (unique.length > MAX_PICK)
    throw new ServiceError(`Pick at most ${MAX_PICK} sources at a time.`);
  unique.forEach((id) => requireId(id, what));
  return unique;
}

const titleSchema = z
  .string()
  .trim()
  .min(1, "Give the source a title.")
  .max(TITLE_MAX, `Keep the title under ${TITLE_MAX} characters.`);

const noteSchema = z
  .string()
  .trim()
  .max(NOTE_MAX, `Keep the note under ${NOTE_MAX} characters.`)
  .transform((note) => (note ? note : null));

const subjectsSchema = z
  .array(z.string())
  .transform(normalizeSubjects)
  .pipe(
    z
      .array(
        z
          .string()
          .max(SUBJECT_MAX_LENGTH, `Keep each subject under ${SUBJECT_MAX_LENGTH} characters.`),
      )
      .min(1, "Add at least one subject.")
      .max(MAX_SUBJECTS, `Use at most ${MAX_SUBJECTS} subjects.`),
  );

function parseOrServiceError<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ServiceError(parsed.error.issues[0]?.message ?? "Check the form.");
  return parsed.data;
}

function requireUrl(url: string) {
  const info = libraryUrlInfo(url);
  if (!info) throw new ServiceError(BAD_URL);
  return info;
}

// ─── Reads ───────────────────────────────────────────────────────────────────

// The id is written qualified on purpose: drizzle renders a bare column inside a single-table
// select, and a bare "id" here would resolve to sources.id instead of library_sources.id.
const usedInTopics = sql<number>`(
  select count(distinct s.topic_id)::int from sources s
  where s.library_source_id = "library_sources"."id"
)`;

const entryColumns = {
  id: librarySources.id,
  url: librarySources.url,
  title: librarySources.title,
  kind: librarySources.kind,
  domain: librarySources.domain,
  subjects: librarySources.subjects,
  note: librarySources.note,
  status: librarySources.status,
  origin: librarySources.origin,
  usedInTopics,
  createdAt: librarySources.createdAt,
  reviewedAt: librarySources.reviewedAt,
};

async function selectEntries(where: SQL | undefined): Promise<LibraryEntry[]> {
  return db
    .select(entryColumns)
    .from(librarySources)
    .where(where)
    .orderBy(asc(sql`lower(${librarySources.title})`), asc(librarySources.createdAt));
}

async function requireEntry(id: string): Promise<LibraryEntry> {
  requireId(id, "library source");
  const [entry] = await selectEntries(eq(librarySources.id, id));
  if (!entry) throw new ServiceError("That library source does not exist.", "not_found");
  return entry;
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Entries filtered by status (default "approved"), subject and a search over title, address, domain
 * and note. "all" means every status except archived; ask for "archived" to see those.
 */
export async function listLibrary(
  opts: { status?: LibraryStatus | "all"; subject?: string; query?: string } = {},
): Promise<LibraryEntry[]> {
  const status = opts.status ?? "approved";
  const conditions: (SQL | undefined)[] = [
    status === "all"
      ? inArray(librarySources.status, ["proposed", "approved", "rejected"])
      : eq(librarySources.status, status),
  ];
  const subject = opts.subject ? normalizeSubject(opts.subject) : "";
  if (subject) conditions.push(sql`${librarySources.subjects} @> ARRAY[${subject}]::text[]`);
  const query = opts.query?.trim();
  if (query) {
    const pattern = `%${escapeLike(query)}%`;
    conditions.push(
      or(
        ilike(librarySources.title, pattern),
        ilike(librarySources.url, pattern),
        ilike(librarySources.domain, pattern),
        ilike(librarySources.note, pattern),
      ),
    );
  }
  return selectEntries(and(...conditions));
}

/** Subjects of approved entries with how many entries use each, most used first. */
export async function listSubjects(): Promise<{ subject: string; count: number }[]> {
  const result = await db.execute(sql`
    select subject, count(*)::int as count
    from library_sources, unnest(subjects) as subject
    where status = 'approved'
    group by subject
    order by count desc, subject asc
  `);
  return (result as unknown as { rows: { subject: string; count: number }[] }).rows;
}

// ─── Owner writes ────────────────────────────────────────────────────────────

const addInputSchema = z.object({
  url: z.string(),
  title: titleSchema,
  subjects: subjectsSchema,
  note: noteSchema.optional(),
});

/** Approves an existing entry the owner has just added or saved by hand. */
async function approveByOwner(id: string): Promise<LibraryEntry> {
  await db
    .update(librarySources)
    .set({ status: "approved", reviewedAt: new Date() })
    .where(eq(librarySources.id, id));
  return requireEntry(id);
}

/**
 * Adds a source by URL, approved at once because the owner added it. The same page (after
 * canonicalizing) is one entry: an existing entry is returned with `existed: true` and keeps its
 * own title, subjects and note (the new ones are not applied, so callers must say so), and one
 * that was proposed, rejected or archived becomes approved.
 */
export async function addLibrarySourceDetailed(input: {
  url: string;
  title: string;
  subjects: string[];
  note?: string;
}): Promise<{ entry: LibraryEntry; existed: boolean }> {
  const parsed = parseOrServiceError(addInputSchema, input);
  const info = requireUrl(parsed.url);

  const [existing] = await db
    .select({ id: librarySources.id, status: librarySources.status })
    .from(librarySources)
    .where(eq(librarySources.url, info.url));
  if (existing) {
    const entry =
      existing.status === "approved"
        ? await requireEntry(existing.id)
        : await approveByOwner(existing.id);
    return { entry, existed: true };
  }

  const [inserted] = await db
    .insert(librarySources)
    .values({
      url: info.url,
      title: parsed.title,
      kind: info.kind,
      domain: info.domain,
      subjects: parsed.subjects,
      note: parsed.note ?? null,
      status: "approved",
      origin: "owner",
      reviewedAt: new Date(),
    })
    .onConflictDoNothing({ target: librarySources.url })
    .returning({ id: librarySources.id });
  if (inserted) return { entry: await requireEntry(inserted.id), existed: false };

  // Lost a race with another add of the same page: treat it as the existing-entry case.
  const [raced] = await db
    .select({ id: librarySources.id })
    .from(librarySources)
    .where(eq(librarySources.url, info.url));
  if (!raced) throw new Error("Insert into library_sources returned no row.");
  return { entry: await approveByOwner(raced.id), existed: true };
}

/**
 * Records a page the research call found as a `proposed` entry with origin `research`, for the
 * owner to approve. Never touches an existing row: the same page (canonical) keeps whatever status
 * and origin it has, so a rejected page is not proposed again. Never fetches or calls a model;
 * the caller has already checked the link. Returns the entry's id and whether it was new.
 */
export async function proposeResearchSource(input: {
  url: string;
  title: string;
  subjects: string[];
  note?: string;
}): Promise<{ id: string; status: LibraryStatus; created: boolean } | null> {
  const info = libraryUrlInfo(input.url);
  if (!info) return null;
  const title = input.title.trim().slice(0, TITLE_MAX) || info.domain;
  const subjects = normalizeSubjects(input.subjects)
    .map((s) => s.slice(0, SUBJECT_MAX_LENGTH))
    .slice(0, MAX_SUBJECTS);
  const note = input.note?.trim().slice(0, NOTE_MAX) || null;
  const [inserted] = await db
    .insert(librarySources)
    .values({
      url: info.url,
      title,
      kind: info.kind,
      domain: info.domain,
      subjects: subjects.length > 0 ? subjects : ["general"],
      note,
      status: "proposed",
      origin: "research",
    })
    .onConflictDoNothing({ target: librarySources.url })
    .returning({ id: librarySources.id, status: librarySources.status });
  if (inserted) return { id: inserted.id, status: inserted.status, created: true };
  const [existing] = await db
    .select({ id: librarySources.id, status: librarySources.status })
    .from(librarySources)
    .where(eq(librarySources.url, info.url));
  return existing ? { ...existing, created: false } : null;
}

/** `addLibrarySourceDetailed` without the flag. */
export async function addLibrarySource(input: {
  url: string;
  title: string;
  subjects: string[];
  note?: string;
}): Promise<LibraryEntry> {
  return (await addLibrarySourceDetailed(input)).entry;
}

const updateInputSchema = z.object({
  title: titleSchema.optional(),
  subjects: subjectsSchema.optional(),
  note: noteSchema.optional(),
});

export async function updateLibrarySource(
  id: string,
  input: { title?: string; subjects?: string[]; note?: string },
): Promise<LibraryEntry> {
  await requireEntry(id);
  const parsed = parseOrServiceError(updateInputSchema, input);
  const values: Partial<typeof librarySources.$inferInsert> = {};
  if (parsed.title !== undefined) values.title = parsed.title;
  if (parsed.subjects !== undefined) values.subjects = parsed.subjects;
  if (parsed.note !== undefined) values.note = parsed.note;
  if (Object.keys(values).length > 0) {
    await db.update(librarySources).set(values).where(eq(librarySources.id, id));
  }
  return requireEntry(id);
}

/** The owner's decision on a source. Approving brings a rejected or archived entry back. */
export async function reviewLibrarySource(
  id: string,
  decision: "approve" | "reject",
): Promise<LibraryEntry> {
  if (decision !== "approve" && decision !== "reject") {
    throw new ServiceError("Choose approve or reject.");
  }
  await requireEntry(id);
  await db
    .update(librarySources)
    .set({ status: decision === "approve" ? "approved" : "rejected", reviewedAt: new Date() })
    .where(eq(librarySources.id, id));
  return requireEntry(id);
}

/** Hides the entry everywhere. Topic sources linked to it keep their link. */
export async function archiveLibrarySource(id: string): Promise<void> {
  await requireEntry(id);
  await db.update(librarySources).set({ status: "archived" }).where(eq(librarySources.id, id));
}

// ─── Starter packs ───────────────────────────────────────────────────────────

/** Packs are registered here; each file is validated when first used. */
const PACK_FILES: unknown[] = [javascriptPack];

let packs: StarterPack[] | undefined;
function starterPacks(): StarterPack[] {
  packs ??= PACK_FILES.map((file) => starterPackSchema.parse(file));
  return packs;
}

function requirePack(subject: string, available: StarterPack[]): StarterPack {
  const wanted = normalizeSubject(subject);
  const pack = available.find((p) => p.subject === wanted);
  if (!pack) throw new ServiceError("There is no starter pack for that subject.", "not_found");
  return pack;
}

/** Canonical URLs of a pack's entries. */
const packUrls = (pack: StarterPack): string[] =>
  pack.entries.flatMap((e) => canonicalLibraryUrl(e.url) ?? []);

/** `available` is the pack registry; only tests pass their own, so they never touch real packs. */
/**
 * `alreadyInLibrary` counts a pack's entries whose address is in the library in ANY state
 * (proposed, approved, rejected or archived): exactly the ones an import would skip.
 */
export async function listStarterPacks(
  available: StarterPack[] = starterPacks(),
): Promise<{ subject: string; label: string; entryCount: number; alreadyInLibrary: number }[]> {
  return Promise.all(
    available.map(async (pack) => {
      const urls = [...new Set(packUrls(pack))];
      const present = await db
        .select({ url: librarySources.url })
        .from(librarySources)
        .where(inArray(librarySources.url, urls));
      return {
        subject: pack.subject,
        label: pack.label,
        entryCount: pack.entries.length,
        alreadyInLibrary: present.length,
      };
    }),
  );
}

/**
 * Adds a pack's entries as proposed. A URL already in the library in any state (including rejected
 * or archived) is skipped, so importing twice adds nothing the second time.
 */
export async function importStarterPack(
  subject: string,
  available: StarterPack[] = starterPacks(),
): Promise<{ added: number; skipped: number }> {
  const pack = requirePack(subject, available);
  const values = pack.entries.flatMap((entry) => {
    const info = libraryUrlInfo(entry.url);
    if (!info) return [];
    return [
      {
        url: info.url,
        title: entry.title,
        kind: info.kind,
        domain: info.domain,
        subjects: normalizeSubjects(entry.subjects),
        note: entry.note || null,
        status: "proposed" as const,
        origin: "starter_pack" as const,
      },
    ];
  });
  const inserted = await db
    .insert(librarySources)
    .values(values)
    .onConflictDoNothing({ target: librarySources.url })
    .returning({ id: librarySources.id });
  return { added: inserted.length, skipped: pack.entries.length - inserted.length };
}

// ─── Topics ──────────────────────────────────────────────────────────────────

async function requireTopic(topicId: string) {
  const topic = idSchema.safeParse(topicId).success ? await getTopic(topicId) : null;
  if (!topic) throw new ServiceError("That topic does not exist.", "not_found");
  return topic;
}

/**
 * Approved entries the topic does not have yet, split by whether a subject appears in the topic's
 * title or goal. Entries already linked to the topic, or whose page is already one of its web
 * sources, are left out.
 */
export async function librarySourcesForTopic(
  topicId: string,
): Promise<{ suggested: LibraryEntry[]; other: LibraryEntry[] }> {
  const topic = await requireTopic(topicId);
  const present = await db
    .select({ url: sources.url, librarySourceId: sources.librarySourceId })
    .from(sources)
    .where(eq(sources.topicId, topicId));
  const linked = new Set(present.flatMap((s) => (s.librarySourceId ? [s.librarySourceId] : [])));
  const urls = new Set(present.flatMap((s) => (s.url ? (canonicalLibraryUrl(s.url) ?? []) : [])));

  const approved = await listLibrary({ status: "approved" });
  const available = approved.filter((e) => !linked.has(e.id) && !urls.has(e.url));
  return {
    suggested: available.filter((e) => subjectsMatch(topic, e.subjects)),
    other: available.filter((e) => !subjectsMatch(topic, e.subjects)),
  };
}

/** Loads entries for adding to a topic; every one must exist and be approved. */
export async function approvedEntries(ids: string[]): Promise<LibraryEntry[]> {
  const entries = await selectEntries(inArray(librarySources.id, ids));
  const byId = new Map(entries.map((e) => [e.id, e]));
  const ordered = ids.map((id) => byId.get(id));
  const missing = ordered.some((e) => !e);
  if (missing) throw new ServiceError("One of those library sources does not exist.", "not_found");
  const pending = ordered.filter((e): e is LibraryEntry => !!e && e.status !== "approved");
  if (pending.length > 0) {
    throw new ServiceError(
      `Approve ${pending.map((e) => `"${e.title}"`).join(", ")} in the library before using it.`,
    );
  }
  return ordered as LibraryEntry[];
}

function reason(error: unknown): string {
  return error instanceof ServiceError ? error.message : "Something went wrong queueing it.";
}

/**
 * Adds approved library sources to a topic as normal URL sources, linked to their entry and
 * ingested by the existing pipeline. An entry already on the topic is skipped. If one fails to
 * queue, the ones before it stay added and the error names the failed source.
 */
export async function addLibrarySourcesToTopic(
  topicId: string,
  librarySourceIds: string[],
): Promise<{ added: number }> {
  await requireTopic(topicId);
  const ids = requireIds(librarySourceIds, "library source");
  const entries = await approvedEntries(ids);

  const already = await db
    .select({ librarySourceId: sources.librarySourceId })
    .from(sources)
    .where(and(eq(sources.topicId, topicId), isNotNull(sources.librarySourceId)));
  const onTopic = new Set(already.map((s) => s.librarySourceId));

  let added = 0;
  for (const entry of entries) {
    if (onTopic.has(entry.id)) continue;
    try {
      await addUrlSource(topicId, entry.url, { librarySourceId: entry.id });
      added += 1;
    } catch (error) {
      throw new ServiceError(
        `Could not add "${entry.title}": ${reason(error)}${added > 0 ? ` ${added} earlier source(s) were added.` : ""}`,
        error instanceof ServiceError ? error.code : "unavailable",
      );
    }
  }
  return { added };
}

/**
 * Saves a topic's web source to the library as an approved entry (or links it to the entry that
 * already has its address, approving that entry). Paste, upload and capture sources are refused.
 */
export async function saveSourceToLibrary(
  sourceId: string,
  input: { subjects: string[]; title?: string },
): Promise<LibraryEntry> {
  requireId(sourceId, "source");
  const [source] = await db.select().from(sources).where(eq(sources.id, sourceId));
  if (!source) throw new ServiceError("That source does not exist.", "not_found");
  if (source.origin !== "url" || !source.url) throw new ServiceError(NOT_WEB_SOURCE);
  if (source.librarySourceId) {
    const [linked] = await selectEntries(eq(librarySources.id, source.librarySourceId));
    if (linked) {
      // Saving is the owner's explicit choice, so a rejected or archived entry comes back.
      return linked.status === "approved" ? linked : approveByOwner(linked.id);
    }
  }

  const subjects = parseOrServiceError(subjectsSchema, input.subjects);
  const info = requireUrl(source.url);
  const title = parseOrServiceError(titleSchema, input.title ?? source.title ?? info.domain);

  const [existing] = await db
    .select({ id: librarySources.id, status: librarySources.status })
    .from(librarySources)
    .where(eq(librarySources.url, info.url));
  let entryId = existing?.id;
  if (existing) {
    if (existing.status !== "approved") await approveByOwner(existing.id);
  } else {
    const [inserted] = await db
      .insert(librarySources)
      .values({
        url: info.url,
        title,
        kind: info.kind,
        domain: info.domain,
        subjects,
        status: "approved",
        origin: "owner",
        reviewedAt: new Date(),
      })
      .onConflictDoNothing({ target: librarySources.url })
      .returning({ id: librarySources.id });
    entryId = inserted?.id;
  }
  if (!entryId) {
    const [raced] = await db
      .select({ id: librarySources.id })
      .from(librarySources)
      .where(eq(librarySources.url, info.url));
    entryId = raced!.id;
    await approveByOwner(entryId);
  }

  await db.update(sources).set({ librarySourceId: entryId }).where(eq(sources.id, sourceId));
  return requireEntry(entryId);
}

/**
 * Creates a topic and adds the chosen approved library sources to it. Entries are checked before
 * the topic exists, so a bad pick creates nothing. If a source then fails to queue, the topic is
 * kept and `TopicPartiallyCreatedError` (with its `topicId`) says which one.
 */
export async function startTopicFromLibrary(input: {
  title: string;
  depth: TopicInput["depth"];
  goal?: string;
  librarySourceIds: string[];
}): Promise<{ topicId: string }> {
  const ids = requireIds(input.librarySourceIds, "library source");
  const entries = await approvedEntries(ids);
  const topic = await createTopic({ title: input.title, depth: input.depth, goal: input.goal });

  for (const entry of entries) {
    try {
      await addUrlSource(topic.id, entry.url, { librarySourceId: entry.id });
    } catch (error) {
      throw new TopicPartiallyCreatedError(
        `The topic was created, but "${entry.title}" could not be added: ${reason(error)} Open the topic to add it again.`,
        topic.id,
      );
    }
  }
  return { topicId: topic.id };
}
