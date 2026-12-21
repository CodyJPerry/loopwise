import { describe, expect, it } from "vitest";
import {
  decideNextStep,
  describeTopicProgress,
  practiceHint,
  type NextStepInput,
  type StepConcept,
} from "@/lib/next-step";

const rules = { scoreThreshold: 0.8, minDays: 2, requireWritten: true };
const now = new Date("2026-12-19T12:00:00Z");
const concept = (over: Partial<StepConcept> = {}): StepConcept => ({
  name: "Closure",
  mastered: false,
  score: 0.5,
  writtenAttempts: 1,
  distinctDays: 1,
  ...over,
});
const base: NextStepInput = {
  moduleHref: "/topics/t/modules/m",
  now,
  rules,
  concepts: [
    concept({ name: "A", mastered: true, score: 0.9, distinctDays: 2 }),
    concept({ name: "B" }),
  ],
  studyGuideReady: true,
  assessment: null,
  retake: null,
  canStartAssessment: false,
  lessons: null,
};

describe("practiceHint", () => {
  it("points at a concept with no graded answers first", () => {
    expect(practiceHint([concept({ name: "X" }), concept({ name: "Y", score: null })], rules)).toBe(
      "practise Y",
    );
  });
  it("then the lowest score below the threshold", () => {
    expect(
      practiceHint([concept({ name: "X", score: 0.6 }), concept({ name: "Y", score: 0.3 })], rules),
    ).toBe("practise Y (30% of 80%)");
  });
  it("then a missing written answer", () => {
    expect(practiceHint([concept({ score: 0.9, writtenAttempts: 0 })], rules)).toBe(
      "write an answer on Closure",
    );
  });
  it("then the day rule, when only days are missing", () => {
    expect(practiceHint([concept({ score: 0.9 })], rules)).toBe(
      "answer again on another day (2-day rule)",
    );
  });
  it("has nothing to say when every concept is ready", () => {
    expect(practiceHint([concept({ mastered: true })], rules)).toBeNull();
  });
});

describe("decideNextStep: lessons", () => {
  const unread = (over: Partial<NonNullable<NextStepInput["lessons"]>> = {}) => ({
    gateOpen: false,
    status: "ready" as const,
    next: { position: 2, title: "Terminal vs Node", minutes: 8 },
    count: 4,
    ...over,
  });

  it("points at the first unread lesson before practice or study", () => {
    const step = decideNextStep({ ...base, studyGuideReady: false, lessons: unread() });
    expect(step).toEqual({
      kind: "read",
      status: "Lesson 2 of 4: Terminal vs Node",
      action: "Read lesson",
      href: "/topics/t/modules/m/lessons/2",
      tone: "action",
      lesson: { position: 2, title: "Terminal vs Node", count: 4, minutes: 8 },
    });
  });

  it("beats readiness: unread lessons keep the assessment closed", () => {
    expect(decideNextStep({ ...base, canStartAssessment: true, lessons: unread() }).kind).toBe(
      "read",
    );
  });

  it("beats a retake, but not an assessment already in flight", () => {
    const retake = {
      availableAt: now,
      allowed: true,
      done: 1,
      total: 1,
      practiceSetId: null,
      practiceSetReady: false,
    };
    expect(decideNextStep({ ...base, retake, lessons: unread() }).kind).toBe("read");
    const inFlight = {
      id: "a",
      status: "in_progress" as const,
      answered: 1,
      total: 4,
    };
    expect(decideNextStep({ ...base, assessment: inFlight, lessons: unread() }).kind).toBe(
      "resume-assessment",
    );
  });

  it("falls through once the gate is open or lessons do not apply", () => {
    expect(decideNextStep({ ...base, lessons: unread({ gateOpen: true, next: null }) }).kind).toBe(
      "practise",
    );
    expect(decideNextStep({ ...base, lessons: null }).kind).toBe("practise");
  });

  it("says what is happening when there is no lesson to open", () => {
    expect(
      decideNextStep({ ...base, lessons: unread({ status: "generating", next: null, count: 0 }) }),
    ).toMatchObject({
      kind: "read",
      status: "Lessons are being written",
      action: "Open the lessons",
      href: "/topics/t/modules/m",
      tone: "busy",
    });
    expect(
      decideNextStep({ ...base, lessons: unread({ status: "none", next: null, count: 0 }) }),
    ).toMatchObject({ status: "Lessons are not written yet", action: "Open the lessons" });
    expect(
      decideNextStep({ ...base, lessons: unread({ status: "failed", next: null, count: 0 }) }),
    ).toMatchObject({ status: "Lessons could not be written", action: "Try again" });
    for (const status of ["none", "generating", "failed"] as const) {
      expect(
        decideNextStep({ ...base, lessons: unread({ status, next: null, count: 0 }) }).lesson,
      ).toBeUndefined();
    }
  });

  it("uses no dashes", () => {
    const text = JSON.stringify(decideNextStep({ ...base, lessons: unread() }));
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("decideNextStep", () => {
  it("resumes an in-progress assessment before anything else", () => {
    const step = decideNextStep({
      ...base,
      assessment: { id: "a", status: "in_progress", answered: 2, total: 4 },
      retake: {
        availableAt: now,
        allowed: true,
        done: 1,
        total: 1,
        practiceSetId: "p",
        practiceSetReady: true,
      },
    });
    expect(step.kind).toBe("resume-assessment");
    expect(step.status).toBe("Assessment in progress, 2 of 4 saved");
    expect(step.href).toBe("/topics/t/modules/m/assessment/a");
  });

  it("sends a Not Yet learner to the prescription set while it is unfinished", () => {
    const step = decideNextStep({
      ...base,
      retake: {
        availableAt: new Date(now.getTime() + 18 * 3_600_000),
        allowed: false,
        done: 0,
        total: 1,
        practiceSetId: "p",
        practiceSetReady: true,
      },
    });
    expect(step.kind).toBe("prescription");
    expect(step.status).toBe("Not Yet: retake opens in 18 h, 0 of 1 prescription done");
    expect(step.href).toBe("/topics/t/modules/m/practice/p");
  });

  it("waits on the module page once the prescription is done but the cooldown is not", () => {
    const step = decideNextStep({
      ...base,
      retake: {
        availableAt: new Date(now.getTime() + 60_000),
        allowed: false,
        done: 1,
        total: 1,
        practiceSetId: "p",
        practiceSetReady: true,
      },
    });
    expect(step.kind).toBe("wait-retake");
    expect(step.status).toContain("1 of 1 prescription done");
  });

  it("offers the retake once it is allowed", () => {
    const step = decideNextStep({
      ...base,
      retake: {
        availableAt: now,
        allowed: true,
        done: 1,
        total: 1,
        practiceSetId: "p",
        practiceSetReady: true,
      },
    });
    expect(step).toMatchObject({
      kind: "retake",
      action: "Start the retake",
      href: "/topics/t/modules/m#section-3",
    });
    expect(step.status).toBe("Not Yet: retake open, 1 of 1 prescription done");
  });

  it("offers the assessment when every concept is ready", () => {
    expect(decideNextStep({ ...base, canStartAssessment: true }).kind).toBe("assess");
  });

  it("otherwise practises, with readiness and the next hint", () => {
    const step = decideNextStep(base);
    expect(step.kind).toBe("practise");
    expect(step.status).toBe("1 of 2 concepts ready; next: practise B (50% of 80%)");
    expect(step.href).toBe("/topics/t/modules/m#section-2");
  });

  it("starts with the study guide on a fresh module", () => {
    const step = decideNextStep({
      ...base,
      studyGuideReady: false,
      concepts: [concept({ score: null, writtenAttempts: 0, distinctDays: 0 })],
    });
    expect(step.kind).toBe("study");
    expect(step.href).toBe("/topics/t/modules/m");
  });
});

describe("describeTopicProgress", () => {
  const topic = {
    generationStatus: "ready" as const,
    sourceCount: 1,
    moduleCount: 7,
    masteredCount: 1,
    currentPosition: 2,
    assessment: null,
  };
  it("shows the module and mastered counts", () => {
    expect(describeTopicProgress(topic, now)).toEqual({
      progress: "Module 2 of 7 · 1 mastered",
      status: "In progress",
      tone: "idle",
    });
  });
  it("shows a Not Yet with the retake wait", () => {
    const retakeAvailableAt = new Date(now.getTime() + 18 * 3_600_000);
    expect(
      describeTopicProgress({ ...topic, assessment: { status: "not_yet", retakeAvailableAt } }, now)
        .status,
    ).toBe("Not Yet, retake opens in 18 h");
  });
  it("shows generation and empty topics", () => {
    expect(
      describeTopicProgress({ ...topic, moduleCount: 0, generationStatus: "mapping" }, now).status,
    ).toBe("Generating");
    expect(
      describeTopicProgress(
        { ...topic, moduleCount: 0, sourceCount: 0, generationStatus: "idle" },
        now,
      ).status,
    ).toBe("No sources yet");
  });
  it("calls a finished topic mastered", () => {
    expect(
      describeTopicProgress({ ...topic, masteredCount: 7, currentPosition: null }, now),
    ).toMatchObject({
      progress: "7 of 7 modules mastered",
      status: "Mastered",
    });
  });
});

describe("toNextStepInput", () => {
  it("finds the prescription set and the active assessment", async () => {
    const { toNextStepInput } = await import("@/lib/next-step");
    const input = toNextStepInput(
      {
        module: { id: "m", topicId: "t" },
        concepts: [
          {
            name: "A",
            evidence: { score: 0.4, writtenAttempts: 1, distinctDays: 1 },
            evaluation: { mastered: false },
          },
        ],
        studyGuide: { status: "ready" },
        practiceSets: [
          { id: "x", reason: "targeted", status: "ready", assessmentId: null },
          { id: "p", reason: "prescription", status: "ready", assessmentId: "a1" },
        ],
        assessments: [
          { id: "a1", status: "not_yet" },
          { id: "a2", status: "in_progress" },
        ],
        activeAssessmentId: "a2",
        retake: {
          assessmentId: "a1",
          retakeAvailableAt: now,
          allowed: false,
          prescription: [{ done: true }],
        },
        canStartAssessment: { allowed: false },
      },
      {
        now,
        rules,
        activeCounts: { answered: 1, total: 4 },
        lessons: { gateOpen: false, status: "ready", next: null, count: 2 },
      },
    );
    expect(input.lessons).toEqual({ gateOpen: false, status: "ready", next: null, count: 2 });
    expect(input.moduleHref).toBe("/topics/t/modules/m");
    expect(input.assessment).toEqual({ id: "a2", status: "in_progress", answered: 1, total: 4 });
    expect(input.retake).toMatchObject({
      practiceSetId: "p",
      practiceSetReady: true,
      done: 1,
      total: 1,
    });
  });
});
