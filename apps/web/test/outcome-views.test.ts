// Render checks for the focus-mode screens that the dev database cannot reach without Claude: the
// assessment outcome (Pass and Not Yet) and the review runner (a question, then the summary).
// Fixture props only: the server actions and the router are stubbed, so there is no database and
// no model call.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/actions/assessments", () => ({ startAssessmentAction: vi.fn() }));
vi.mock("@/server/actions/review", () => ({
  answerReviewItemAction: vi.fn(),
  completeReviewAction: vi.fn(),
  requestReviewQuestionsAction: vi.fn(),
}));
vi.mock("@/server/actions/code-challenges", () => ({
  checkCodeAction: vi.fn(),
  runExamplesAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

const { OutcomeView } = await import("@/components/assessment/outcome-view");
const { ReviewRunner } = await import("@/components/review/review-runner");
const { ReviewSummaryView } = await import("@/components/review/review-summary");
const { toRichText } = await import("@/server/highlight");

type OutcomeProps = Parameters<typeof OutcomeView>[0];
type RunnerProps = Parameters<typeof ReviewRunner>[0];

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const NOW = new Date("2026-12-19T18:00:00Z");
const RULES = { passMean: 0.8, conceptFloor: 0.6 };
const PER_CONCEPT = [
  { slug: "lexical-scoping", name: "Lexical scoping", mean: 0.9, items: 2 },
  { slug: "block-scope", name: "Block scope", mean: 0.5, items: 2 },
];

function assessment(outcome: "passed" | "not_yet"): OutcomeProps["view"] {
  return {
    id: "a1",
    moduleId: "m1",
    topicId: "t1",
    attemptNumber: 1,
    status: outcome,
    error: null,
    startedAt: NOW,
    submittedAt: NOW,
    retakeAvailableAt: outcome === "not_yet" ? new Date(NOW.getTime() + 20 * 3_600_000) : null,
    total: 4,
    answered: 4,
    items: [],
    outcome: {
      outcome,
      overall: outcome === "passed" ? 0.86 : 0.7,
      perConcept:
        outcome === "passed" ? PER_CONCEPT.map((c) => ({ ...c, mean: 0.86 })) : PER_CONCEPT,
      weakConcepts: outcome === "passed" ? [] : ["block-scope"],
      prescription: null,
      retake:
        outcome === "passed"
          ? null
          : {
              allowed: false,
              reasons: ["The retake opens 24 hours after this attempt"],
              availableAt: new Date(NOW.getTime() + 20 * 3_600_000),
            },
    },
  } as OutcomeProps["view"];
}

describe("assessment outcome", () => {
  it("shows Pass with the next module and a link to it", () => {
    const markup = renderToStaticMarkup(
      createElement(OutcomeView, {
        view: assessment("passed"),
        items: [],
        rules: RULES,
        nextModule: { id: "m2", position: 2, title: "What a closure is" },
      }),
    );
    const words = text(markup);
    expect(words).toContain("Passed.");
    expect(words).toContain("86% overall");
    expect(words).toContain("Module 2, What a closure is, is open.");
    expect(markup).toContain('href="/topics/t1/modules/m2"');
    expect(markup).not.toMatch(DASHES);
  });

  it("says Not Yet, never fail, and keeps the retake reason", () => {
    const markup = renderToStaticMarkup(
      createElement(OutcomeView, {
        view: assessment("not_yet"),
        items: [],
        rules: RULES,
        nextModule: null,
      }),
    );
    const words = text(markup);
    expect(words).toContain("Not Yet.");
    expect(words).toContain("70% overall");
    expect(words).toContain("The retake opens 24 hours after this attempt");
    expect(words).toContain("Block scope");
    expect(words).not.toMatch(/\bfail(ed|ure)?\b/i);
    expect(markup).not.toMatch(DASHES);
  });
});

function reviewItem(): RunnerProps["items"][number] {
  const prompt = "Why does `let` inside a loop give each callback its own binding?";
  return {
    itemId: "ri1",
    activityId: "act1",
    position: 1,
    kind: "explain_why",
    prompt,
    concepts: ["block-scope"],
    conceptNames: [{ slug: "block-scope", name: "Block scope" }],
    beyondSource: false,
    rich: { prompt: toRichText(prompt) },
    concept: { id: "c1", slug: "block-scope", name: "Block scope" },
    module: { id: "m1", position: 1, title: "Where variables live" },
    topic: { id: "t1", title: "Closures" },
    result: null,
  } as RunnerProps["items"][number];
}

const CONTEXT: RunnerProps["context"] = {
  starved: [],
  reuseDays: 3,
  exit: { href: "/", label: "Back to Today" },
  timeZone: "UTC",
};

describe("review runner", () => {
  it("shows the question in focus mode: Exit, one segment and the concept chip", () => {
    const markup = renderToStaticMarkup(
      createElement(ReviewRunner, {
        sessionId: "s1",
        items: [reviewItem()],
        initialSummary: null,
        context: CONTEXT,
      }),
    );
    const words = text(markup);
    expect(words).toContain("Exit review");
    expect(words).toContain("1 of 1");
    expect(words).toContain("Block scope");
    expect(words).toContain("its own binding");
    expect(markup).toContain('role="progressbar"');
    expect(markup).not.toMatch(DASHES);
  });

  it("shows the summary with when the concept comes back", () => {
    const outcome = {
      conceptId: "c1",
      name: "Block scope",
      moduleId: "m1",
      topicId: "t1",
      nextDueAt: new Date("2026-12-25T09:00:00Z"),
      intervalDays: 6,
      needsWork: false,
      newlyNeedsWork: false,
    };
    // The runner shows this view once every item has a result; rendered directly here.
    const markup = renderToStaticMarkup(
      createElement(ReviewSummaryView, {
        summary: { answered: 1, total: 1, concepts: [outcome], newlyNeedsWork: [] },
        items: [reviewItem()],
        context: CONTEXT,
      }),
    );
    const words = text(markup);
    expect(words).toContain("Block scope");
    expect(words).toMatch(/6 days/);
    expect(words).not.toMatch(/\bfail(ed|ure)?\b/i);
    expect(markup).not.toMatch(DASHES);
  });
});

describe("FocusBar exit-only mode", () => {
  it("shows Exit without a progress bar or a count", async () => {
    const { FocusBar } = await import("@/components/coach/focus-bar");
    const markup = renderToStaticMarkup(
      createElement(FocusBar, { exit: { href: "/", label: "Exit quiz" } }),
    );
    expect(text(markup)).toContain("Exit quiz");
    expect(markup).not.toContain('role="progressbar"');
    expect(text(markup)).not.toMatch(/\d of \d/);
  });
});
