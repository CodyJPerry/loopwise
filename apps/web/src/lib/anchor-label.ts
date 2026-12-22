// Citations name a passage by its anchor label. Old chunks (and some sources) carry labels that
// are raw ids ("#tab-1", "section_2"), which mean nothing to a learner. These pure helpers decide
// whether a label is readable and how to show it next to the source title.

const HASH_OR_UUID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/;
/** Lowercase tokens joined by - _ or :, with a digit in the label ("tab-1", "section_2"). */
const TOKENS_WITH_DIGIT = /^(?=.*\d)[a-z0-9]+(?:[-_:][a-z0-9]+)+$/;
/** Several lowercase tokens joined by - _ or : ("getting-started"): a slug, not a title. */
const SLUG = /^[a-z]+(?:[-_:][a-z]+)+$/;

/**
 * Whether a label is a raw id rather than words a learner can read: it starts with "#", is a
 * hash or uuid, or is lowercase tokens joined by "-", "_" or ":" ("tab-1", "section_2",
 * "getting-started"). A real word that happens to contain a digit ("css3", "http2", "es6")
 * stays readable.
 */
export function isIdLikeLabel(label: string): boolean {
  const text = label.trim();
  if (!text) return true;
  if (text.startsWith("#")) return true;
  if (/\s/.test(text)) return false;
  return HASH_OR_UUID.test(text) || TOKENS_WITH_DIGIT.test(text) || SLUG.test(text);
}

const FALLBACK = "this passage";

/**
 * Text for a reference to a passage. A readable label follows the source title
 * ("The Concise TypeScript Book, Narrowing"); an id-like label is dropped and the title stands
 * alone. With no title, a readable label stands alone, else a neutral phrase.
 */
export function displayAnchor(label: string, sourceTitle?: string | null): string {
  const title = sourceTitle?.trim() || null;
  const readable = !isIdLikeLabel(label);
  if (readable) return title ? `${title}, ${label.trim()}` : label.trim();
  return title ?? FALLBACK;
}

/** The label of a passage in the reader itself: readable as it is, else its number. */
export function passageName(label: string, position: number): string {
  return isIdLikeLabel(label) ? `Passage ${position + 1}` : label.trim();
}
