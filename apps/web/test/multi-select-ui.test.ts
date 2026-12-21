import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { stepStatusText } from "@/components/module/module-wayfinding";
import { AttemptResultView } from "@/components/quiz/attempt-result";
import { QuestionForm, parsePicks, togglePick } from "@/components/quiz/question-form";
import type { QuestionItem, RichAttemptResult } from "@/lib/quiz";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) => markup.replace(/<[^>]+>/g, "");
/** The Check button's opening tag (its class list holds "disabled:" utilities, so match the attribute). */
const submitButton = (markup: string) => markup.match(/<button type="submit"[^>]*>/)?.[0] ?? "";

const item = {
  activityId: "a1",
  kind: "multi_select",
  prompt: "Which keywords declare a variable?",
  options: ["var", "let", "def", "const"].map((t, index) => ({ index, text: t })),
  conceptNames: [{ slug: "closure", name: "Closure" }],
  rich: { prompt: { blocks: [] } },
} as unknown as QuestionItem;

describe("multi_select drafts", () => {
  it("parses ticks sorted and without duplicates or junk", () => {
    expect(parsePicks("")).toEqual([]);
    expect(parsePicks("3,0,3,x,-1")).toEqual([0, 3]);
  });

  it("toggles one option at a time", () => {
    expect(togglePick("", 2)).toBe("2");
    expect(togglePick("2", 0)).toBe("0,2");
    expect(togglePick("0,2", 2)).toBe("0");
    expect(togglePick("0", 0)).toBe("");
  });
});

describe("multi_select form", () => {
  const render = (draft: string) =>
    renderToStaticMarkup(
      createElement(QuestionForm, {
        item,
        draft,
        onDraftChange: () => {},
        onSubmit: () => {},
        pending: false,
        error: null,
      }),
    );

  it("is a checkbox group that says to select all that apply", () => {
    const html = render("");
    expect(html.match(/type="checkbox"/g)).toHaveLength(4);
    expect(html).not.toContain('type="radio"');
    expect(text(html)).toContain("Select all that apply.");
    expect(text(html)).toContain("Nothing ticked yet");
    // Nothing ticked: Check stays disabled.
    expect(submitButton(html)).toMatch(/\sdisabled=""/);
  });

  it("shows ticked options as checked and enables Check", () => {
    const html = render("0,3");
    expect(html.match(/checked=""/g)).toHaveLength(2);
    expect(text(html)).toContain("2 ticked.");
    expect(submitButton(html)).not.toMatch(/\sdisabled=""/);
    expect(text(html)).toContain("Checked instantly");
  });
});

describe("multi_select result", () => {
  const result = {
    attemptId: "t1",
    createdAt: new Date(),
    response: { optionIndexes: [0, 2] },
    score: 0,
    feedback: "Not quite.",
    conceptsShown: [],
    conceptsMissed: [],
    gradedBy: "rule",
    reveal: { answer: "var, let and const.", rubric: { full: "", partial: "", wrong: "" } },
    multiSelect: {
      options: [
        { index: 0, text: "var", picked: true, correct: true },
        { index: 1, text: "let", picked: false, correct: true },
        {
          index: 2,
          text: "def",
          picked: true,
          correct: false,
          misconception: { statement: "def declares functions in Python.", correction: null },
        },
        { index: 3, text: "const", picked: false, correct: true },
      ],
      correctPicks: 1,
      wrongPicks: 1,
      correctCount: 3,
    },
    rich: {
      feedback: { blocks: [] },
      answer: { blocks: [] },
      rubricFull: null,
      misconception: null,
    },
  } as unknown as RichAttemptResult;

  it("marks every option in words, not colour alone", () => {
    const out = text(
      renderToStaticMarkup(createElement(AttemptResultView, { item, result, tryNumber: 1 })),
    );
    expect(out).toContain("1 of 3 right options ticked");
    expect(out).toContain("1 wrong tick taken off");
    expect(out).toContain("varTicked, correct");
    expect(out).toContain("letMissed, this one is correct");
    expect(out).toContain("defTicked, not correct");
    expect(out).toContain("Why it is tempting: def declares functions in Python.");
    expect(out).toContain("constMissed, this one is correct");
    expect(out).not.toMatch(DASHES);
  });
});

describe("read step status", () => {
  it("adds the lesson estimate when there is a lesson to read", () => {
    expect(
      stepStatusText({
        status: "Lesson 2 of 4: Terminal vs Node",
        lesson: { position: 2, title: "Terminal vs Node", count: 4, minutes: 8 },
      }),
    ).toBe("Lesson 2 of 4: Terminal vs Node. About 8 minutes.");
    expect(stepStatusText({ status: "Lessons are being written" })).toBe(
      "Lessons are being written.",
    );
  });
});
