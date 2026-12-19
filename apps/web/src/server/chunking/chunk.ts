// Chunker: turns ordered "pieces" (a section, a page, a transcript window, a paragraph) into
// chunks. Small neighbours are merged up to ~TARGET tokens, anything above MAX is split at
// paragraph, then sentence, then character boundaries.
import { estimateTokens } from "./tokens";

export type AnchorKind = "time" | "page" | "heading" | "paragraph" | "section";

export type Anchor = { kind: AnchorKind; label: string; value: string };

/** An ordered unit of source text with the anchor of where it starts. */
export type Piece = {
  anchor: Anchor;
  /** Anchor where the piece ends, when it spans a range (a page range, paragraphs 3-5). */
  end?: Anchor;
  text: string;
};

export type DraftChunk = {
  position: number;
  anchor: Anchor;
  text: string;
  tokenCount: number;
};

export const MERGE_TARGET_TOKENS = 500;
export const MAX_CHUNK_TOKENS = 1500;

export type ChunkOptions = {
  /** Merge neighbours while the result stays within this many tokens. 0 disables merging. */
  mergeTarget?: number;
  maxTokens?: number;
};

export function chunkPieces(pieces: Piece[], options: ChunkOptions = {}): DraftChunk[] {
  const mergeTarget = options.mergeTarget ?? MERGE_TARGET_TOKENS;
  const maxTokens = options.maxTokens ?? MAX_CHUNK_TOKENS;

  const sized = pieces
    .map((piece) => ({ ...piece, text: piece.text.trim() }))
    .filter((piece) => piece.text.length > 0)
    .flatMap((piece) => splitOversized(piece, maxTokens));

  const merged: Piece[] = [];
  for (const piece of sized) {
    const last = merged.at(-1);
    const fits =
      last !== undefined &&
      mergeTarget > 0 &&
      estimateTokens(`${last.text}\n\n${piece.text}`) <= mergeTarget;
    if (last && fits) {
      last.text = `${last.text}\n\n${piece.text}`;
      last.end = piece.end ?? piece.anchor;
    } else {
      merged.push({ ...piece });
    }
  }

  return merged.map((piece, position) => ({
    position,
    anchor: spanAnchor(piece.anchor, piece.end),
    text: piece.text,
    tokenCount: estimateTokens(piece.text),
  }));
}

/** A merged chunk keeps the start anchor; page and paragraph ranges get a range label. */
function spanAnchor(start: Anchor, end: Anchor | undefined): Anchor {
  if (!end || end.value === start.value || end.kind !== start.kind) return start;
  if (start.kind === "page") {
    return { kind: "page", label: `pp. ${start.value}-${end.value}`, value: start.value };
  }
  if (start.kind === "paragraph") {
    return { kind: "paragraph", label: `¶ ${start.value}-${end.value}`, value: start.value };
  }
  return start;
}

function splitOversized(piece: Piece, maxTokens: number): Piece[] {
  if (estimateTokens(piece.text) <= maxTokens) return [piece];
  const maxChars = maxTokens * 4;

  const units = piece.text
    .split(/\n{2,}/)
    .flatMap((paragraph) =>
      paragraph.length <= maxChars ? [paragraph] : splitSentences(paragraph, maxChars),
    );

  const parts: string[] = [];
  let current = "";
  for (const unit of units) {
    const joined = current ? `${current}\n\n${unit}` : unit;
    if (current && joined.length > maxChars) {
      parts.push(current);
      current = unit;
    } else {
      current = joined;
    }
  }
  if (current) parts.push(current);
  return parts.map((text) => ({ anchor: piece.anchor, text }));
}

function splitSentences(paragraph: string, maxChars: number): string[] {
  const sentences = paragraph.match(/[^.!?]+(?:[.!?]+["')\]]*\s+|$)/g) ?? [paragraph];
  const out: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    for (const part of hardSplit(sentence, maxChars)) {
      if (current && current.length + part.length > maxChars) {
        out.push(current.trim());
        current = "";
      }
      current += part;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

function hardSplit(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const out: string[] = [];
  for (let i = 0; i < text.length; i += maxChars) out.push(text.slice(i, i + maxChars));
  return out;
}
