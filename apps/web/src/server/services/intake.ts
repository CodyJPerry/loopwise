// Service layer: the Learn add box. One call turns what the learner pasted into a topic with its
// first source already queued for ingestion (fetch and chunk only, no model calls). Each function
// creates the topic and then the source; if the source step fails the topic is deleted again, so a
// failed start never leaves an empty topic behind.
import {
  PLAYLIST_NOTICE,
  classifyIntake,
  isUrlKind,
  provisionalTitle,
  type IntakeKindName,
} from "@/lib/intake";
import { ServiceError } from "@/server/errors";
import {
  addPasteSource,
  addUploadSource,
  addUrlSource,
  type UploadInput,
} from "@/server/services/sources";
import { createTopic, deleteTopic, type Depth } from "@/server/services/topics";

/** `sourceId` is null for a subject: the topic starts with no source. */
export type StartedTopic = { topicId: string; sourceId: string | null };

/** Link kinds that become a single source today. Playlists wait for course companions. */
const LINK_KINDS: readonly IntakeKindName[] = [
  "youtube-video",
  "article",
  "pdf-link",
  "course-outline",
];

/** An optional owner-supplied title wins; blank means use the provisional one. */
function chosenTitle(title: string | undefined, fallback: string): string {
  const trimmed = title?.trim();
  return trimmed ? trimmed : fallback;
}

/**
 * Creates the topic, runs `addSource` against it and deletes the topic if that throws, so the
 * learner's retry starts from nothing. The original error is rethrown, never the cleanup's.
 */
async function createTopicWithSource(
  input: { title: string; depth: Depth },
  addSource: (topicId: string) => Promise<{ id: string }>,
): Promise<StartedTopic> {
  const topic = await createTopic({ title: input.title, depth: input.depth });
  let source: { id: string };
  try {
    source = await addSource(topic.id);
  } catch (error) {
    await deleteTopic(topic.id).catch((cleanupError: unknown) => {
      console.error(
        `[intake] could not remove topic ${topic.id} after a failed start:`,
        cleanupError,
      );
    });
    throw error;
  }
  return { topicId: topic.id, sourceId: source.id };
}

export async function startTopicFromLink(input: {
  url: string;
  title?: string;
  depth: Depth;
}): Promise<StartedTopic> {
  const kind = classifyIntake(input.url);
  if (kind.kind === "youtube-playlist") throw new ServiceError(PLAYLIST_NOTICE);
  if (!isUrlKind(kind) || !LINK_KINDS.includes(kind.kind)) {
    throw new ServiceError("Enter a full web address starting with http:// or https://.");
  }
  return createTopicWithSource(
    { title: chosenTitle(input.title, provisionalTitle(kind)), depth: input.depth },
    (topicId) => addUrlSource(topicId, kind.url),
  );
}

export async function startTopicFromPaste(input: {
  text: string;
  title?: string;
  depth: Depth;
}): Promise<StartedTopic> {
  const text = input.text.trim();
  if (text === "") throw new ServiceError("Paste some text first.");
  const title = chosenTitle(input.title, provisionalTitle({ kind: "pasted-text", text }));
  return createTopicWithSource({ title, depth: input.depth }, (topicId) =>
    addPasteSource(topicId, { title, text }),
  );
}

export async function startTopicFromUpload(input: {
  upload: UploadInput;
  title?: string;
  depth: Depth;
}): Promise<StartedTopic> {
  const fallback = provisionalTitle({ kind: "file", filename: input.upload.filename });
  return createTopicWithSource(
    { title: chosenTitle(input.title, fallback || "Uploaded file"), depth: input.depth },
    (topicId) => addUploadSource(topicId, input.upload),
  );
}

/**
 * A topic with no source yet. The topic page then offers matching library sources. The program
 * shape needs no service: the UI links to `/programs/new?subject=<subject>`.
 */
export async function startTopicFromSubject(input: {
  subject: string;
  depth: Depth;
}): Promise<StartedTopic> {
  const subject = input.subject.trim();
  if (subject === "") throw new ServiceError("Name a subject first.");
  const topic = await createTopic({
    title: provisionalTitle({ kind: "subject", subject }),
    depth: input.depth,
  });
  return { topicId: topic.id, sourceId: null };
}
