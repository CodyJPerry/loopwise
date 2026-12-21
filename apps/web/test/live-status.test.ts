import { describe, expect, it } from "vitest";
import { isInFlight, isRetryNote, statusFingerprint } from "@/lib/live-status";
import type { TopicStatus } from "@/server/services/status";

const base: TopicStatus = {
  topicId: "t",
  generationStatus: "idle",
  generationError: null,
  sources: [{ id: "s", title: "S", status: "ready", error: null, chunkCount: 3 }],
  modules: [
    {
      id: "m",
      position: 1,
      title: "M",
      activityCount: 0,
      quizStatus: "none",
      quizError: null,
      state: "open",
      reasons: [],
      studyGuideStatus: null,
      lessonsStatus: null,
      practiceSets: [],
      assessment: null,
    },
  ],
};

describe("isInFlight", () => {
  it("is false when everything has settled", () => {
    expect(isInFlight(base)).toBe(false);
    expect(isInFlight({ ...base, generationStatus: "ready" })).toBe(false);
    expect(isInFlight({ ...base, generationStatus: "failed" })).toBe(false);
  });

  it("is true while mapping, pathing, ingesting or writing a quiz", () => {
    expect(isInFlight({ ...base, generationStatus: "mapping" })).toBe(true);
    expect(isInFlight({ ...base, generationStatus: "pathing" })).toBe(true);
    for (const status of ["pending", "fetching", "chunking"] as const) {
      expect(isInFlight({ ...base, sources: [{ ...base.sources[0]!, status }] })).toBe(true);
    }
    expect(
      isInFlight({ ...base, modules: [{ ...base.modules[0]!, quizStatus: "generating" }] }),
    ).toBe(true);
  });

  it("is true while lessons are being written, and their arrival changes the fingerprint", () => {
    const mod = base.modules[0]!;
    const writing = { ...base, modules: [{ ...mod, lessonsStatus: "generating" as const }] };
    const ready = { ...base, modules: [{ ...mod, lessonsStatus: "ready" as const }] };
    expect(isInFlight(writing)).toBe(true);
    expect(isInFlight(ready)).toBe(false);
    expect(statusFingerprint(writing)).not.toBe(statusFingerprint(ready));
  });

  it("is true while a study guide, practice set or assessment is being written", () => {
    const mod = base.modules[0]!;
    expect(isInFlight({ ...base, modules: [{ ...mod, studyGuideStatus: "generating" }] })).toBe(
      true,
    );
    expect(
      isInFlight({
        ...base,
        modules: [
          { ...mod, practiceSets: [{ id: "p", reason: "targeted", status: "generating" }] },
        ],
      }),
    ).toBe(true);
    expect(
      isInFlight({
        ...base,
        modules: [{ ...mod, assessment: { id: "x", attemptNumber: 2, status: "generating" } }],
      }),
    ).toBe(true);
  });

  it("does not poll for an assessment the learner is taking", () => {
    const mod = base.modules[0]!;
    expect(
      isInFlight({
        ...base,
        modules: [{ ...mod, assessment: { id: "x", attemptNumber: 1, status: "in_progress" } }],
      }),
    ).toBe(false);
  });

  it("does not poll for sources waiting on the learner", () => {
    expect(
      isInFlight({ ...base, sources: [{ ...base.sources[0]!, status: "needs_transcript" }] }),
    ).toBe(false);
  });
});

describe("statusFingerprint", () => {
  it("changes when a visible field changes and not otherwise", () => {
    expect(statusFingerprint(base)).toBe(statusFingerprint({ ...base }));
    expect(statusFingerprint(base)).not.toBe(
      statusFingerprint({ ...base, sources: [{ ...base.sources[0]!, chunkCount: 4 }] }),
    );
  });
});

describe("isRetryNote", () => {
  it("recognises usage-limit retry notes", () => {
    expect(isRetryNote("Usage limit reached. It will retry automatically.")).toBe(true);
    expect(isRetryNote("Validation failed twice.")).toBe(false);
    expect(isRetryNote(null)).toBe(false);
  });
});
