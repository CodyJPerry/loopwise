// The reading gate as a pure decision: a module's quiz, practice and assessment stay closed until
// every lesson in the module is marked read. A mastered module is exempt, so a Pass is never
// re-locked by lessons that were added later.

export type ReadingGateInput = {
  moduleMastered: boolean;
  /** "none" means lessons were never requested for the module. */
  status: "none" | "generating" | "ready" | "failed";
  lessonCount: number;
  readCount: number;
};

export type ReadingGate = { open: boolean; reasons: string[] };

export const LESSONS_GENERATING = "Lessons are being written.";
export const LESSONS_FAILED = "Lessons could not be written. Try again.";
export const LESSONS_NOT_STARTED = "Lessons have not been written yet.";

/** Open for a mastered module, or when the lessons are ready and all read; otherwise one reason. */
export function decideReadingGate(i: ReadingGateInput): ReadingGate {
  if (i.moduleMastered) return { open: true, reasons: [] };
  switch (i.status) {
    case "none":
      return { open: false, reasons: [LESSONS_NOT_STARTED] };
    case "generating":
      return { open: false, reasons: [LESSONS_GENERATING] };
    case "failed":
      return { open: false, reasons: [LESSONS_FAILED] };
    case "ready": {
      const unread = i.lessonCount - i.readCount;
      if (unread <= 0) return { open: true, reasons: [] };
      return {
        open: false,
        reasons: [`Read ${unread} more ${unread === 1 ? "lesson" : "lessons"} first.`],
      };
    }
  }
}
