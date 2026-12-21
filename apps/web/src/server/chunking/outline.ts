// A companion section's outline markdown to pieces: one piece per lesson, anchored by the lesson's
// heading ("Lesson 2: Title"). The text before the first lesson (the course line) is one piece.
import type { Piece } from "./chunk";
import { markdownToPieces, slugifyHeading } from "./markdown";

const LESSON_HEADING = /^##\s+(Lesson\s+\d+:\s+.+?)(?:\s+\(\d+\s+min\))?\s*$/;

export function outlineToPieces(markdown: string): Piece[] {
  return markdownToPieces(markdown).map((piece) => {
    const firstLine = piece.text.split("\n", 1)[0] ?? "";
    const label = LESSON_HEADING.exec(firstLine)?.[1];
    if (!label || piece.anchor.kind !== "heading") return piece;
    return { ...piece, anchor: { kind: "heading", label, value: slugifyHeading(label) } };
  });
}
