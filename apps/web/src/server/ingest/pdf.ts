// PDF text via pdftotext (poppler). Pages are separated by form feed characters.
import { ServiceError } from "@/server/errors";
import type { Piece } from "../chunking/chunk";
import { CommandMissingError, CommandTimeoutError, run } from "./run";

const PDFTOTEXT_TIMEOUT_MS = 60_000;
const MIN_TEXT_CHARS = 20;

/** Splits pdftotext output into pages on \f. A trailing form feed does not make an empty page. */
export function splitPdfPages(raw: string): string[] {
  const pages = raw.replace(/\r\n?/g, "\n").split("\f");
  if (pages.length > 1 && pages.at(-1)!.trim() === "") pages.pop();
  return pages.map(tidyPage);
}

/** -layout pads columns with runs of spaces; collapse them so tokens go to words. */
function tidyPage(page: string): string {
  return page
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function pagesToPieces(pages: string[]): Piece[] {
  const pieces: Piece[] = [];
  pages.forEach((text, index) => {
    if (!text) return;
    const page = String(index + 1);
    pieces.push({ anchor: { kind: "page", label: `p. ${page}`, value: page }, text });
  });
  return pieces;
}

export async function extractPdfPages(filePath: string): Promise<string[]> {
  let result;
  try {
    result = await run("pdftotext", ["-layout", "-enc", "UTF-8", "--", filePath, "-"], {
      timeoutMs: PDFTOTEXT_TIMEOUT_MS,
    });
  } catch (error) {
    if (error instanceof CommandMissingError) {
      throw new ServiceError(
        "Reading PDFs needs pdftotext, which is not installed. Install it with: brew install poppler",
        "unavailable",
      );
    }
    if (error instanceof CommandTimeoutError) {
      throw new ServiceError("That PDF took too long to read.");
    }
    throw error;
  }
  if (result.code !== 0) {
    throw new ServiceError("That PDF could not be read. It may be damaged or password protected.");
  }
  const pages = splitPdfPages(result.stdout);
  if (pages.join("").replace(/\s/g, "").length < MIN_TEXT_CHARS) {
    throw new ServiceError(
      "This PDF has no text layer (it looks like scanned images), and scanned PDFs are not supported yet. Paste the text instead.",
    );
  }
  return pages;
}
