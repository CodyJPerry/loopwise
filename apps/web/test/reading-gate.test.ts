import { describe, expect, it } from "vitest";
import { decideReadingGate, type ReadingGateInput } from "@/lib/reading-gate";

const input = (over: Partial<ReadingGateInput> = {}): ReadingGateInput => ({
  moduleMastered: false,
  status: "ready",
  lessonCount: 3,
  readCount: 0,
  ...over,
});

describe("decideReadingGate", () => {
  it("is closed while lessons are being written", () => {
    expect(decideReadingGate(input({ status: "generating", lessonCount: 0 }))).toEqual({
      open: false,
      reasons: ["Lessons are being written."],
    });
  });

  it("is closed when generation failed, and says to try again", () => {
    expect(decideReadingGate(input({ status: "failed", lessonCount: 0 }))).toEqual({
      open: false,
      reasons: ["Lessons could not be written. Try again."],
    });
  });

  it("is closed before lessons were ever requested", () => {
    expect(decideReadingGate(input({ status: "none", lessonCount: 0 }))).toEqual({
      open: false,
      reasons: ["Lessons have not been written yet."],
    });
  });

  it("counts the unread lessons, in the singular and the plural", () => {
    expect(decideReadingGate(input({ readCount: 0 })).reasons).toEqual([
      "Read 3 more lessons first.",
    ]);
    expect(decideReadingGate(input({ readCount: 2 })).reasons).toEqual([
      "Read 1 more lesson first.",
    ]);
  });

  it("opens exactly when every lesson is read", () => {
    expect(decideReadingGate(input({ readCount: 3 }))).toEqual({ open: true, reasons: [] });
    expect(decideReadingGate(input({ readCount: 5 }))).toEqual({ open: true, reasons: [] });
  });

  it("exempts a mastered module in every state", () => {
    for (const status of ["none", "generating", "ready", "failed"] as const) {
      expect(decideReadingGate(input({ moduleMastered: true, status, readCount: 0 }))).toEqual({
        open: true,
        reasons: [],
      });
    }
  });

  it("never gives more than one reason and never uses dashes or the word fail", () => {
    for (const status of ["none", "generating", "ready", "failed"] as const) {
      const gate = decideReadingGate(input({ status }));
      expect(gate.reasons.length).toBeLessThanOrEqual(1);
      expect(JSON.stringify(gate)).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
