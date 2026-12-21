import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The card imports the real server actions and the router; stub both so nothing is touched.
vi.mock("@/server/actions/program-replans", () => ({
  requestReplanAction: vi.fn(),
  acceptReplanAction: vi.fn(),
  dismissReplanAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const { PlanCheckPanel } = await import("@/components/programs/replan-card");
const { CourseOutline } = await import("@/components/programs/program-courses");
import type { PlanCheckState } from "@/lib/plan-check";
import type { CourseView } from "@/server/services/programs";
import type { ReplanView } from "@/server/services/program-replans";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const course = (over: Partial<CourseView> = {}): CourseView => ({
  id: "c3",
  position: 3,
  title: "Generics",
  goal: "Write reusable typed functions.",
  topicId: null,
  completedAt: null,
  state: "locked",
  reasons: [],
  progress: null,
  objectives: ["Write a generic function with constraints"],
  hours: 8,
  whyHere: null,
  ...over,
});

const replan = (over: Partial<ReplanView> = {}): ReplanView => ({
  id: "r1",
  programId: "p1",
  afterCourseId: "c1",
  afterPosition: 1,
  status: "ready",
  error: null,
  summary: "Literal types stayed weak.",
  changes: [
    {
      op: "insert",
      afterPosition: 1,
      reason: "Literal types scored below 0.6.",
      course: {
        title: "Literal types",
        goal: "Use precise types.",
        objectives: ["Explain how literal types widen"],
        hours: 4,
      },
    },
    {
      op: "edit",
      reason: "Type parameter inference was shaky.",
      target: { courseId: "c3", position: 3, title: "Generics" },
      edit: { hours: 10, title: "Generics in depth" },
    },
    {
      op: "remove",
      reason: "Already mastered.",
      target: { courseId: "c4", position: 4, title: "Basics again" },
    },
  ],
  createdAt: new Date("2026-12-20T10:00:00Z"),
  ...over,
});

const state = (over: Partial<PlanCheckState<ReplanView>> = {}): PlanCheckState<ReplanView> => ({
  open: [],
  offer: null,
  decided: null,
  ...over,
});

const render = (s: PlanCheckState<ReplanView>, courses = [course()]) =>
  renderToStaticMarkup(createElement(PlanCheckPanel, { programId: "p1", state: s, courses }));

describe("PlanCheckPanel", () => {
  it("renders nothing when there is nothing to check or show", () => {
    expect(render(state())).toBe("");
  });

  it("offers the check after a completed course, with the course id in the form", () => {
    const html = render(
      state({ offer: { course: course({ id: "c1", position: 1 }), lastError: null } }),
    );
    expect(html).toContain('id="plan-check"');
    expect(html).toContain('name="programId" value="p1"');
    expect(html).toContain('name="courseId" value="c1"');
    expect(text(html)).toContain("Course 1 done");
    expect(text(html)).toContain("Check the plan against how this went");
  });

  it("shows the last failed check's error next to the offer", () => {
    const html = render(
      state({
        offer: { course: course({ id: "c1", position: 1 }), lastError: "Interrupted; try again" },
      }),
    );
    expect(text(html)).toContain("The last check did not finish: Interrupted; try again");
  });

  it("shows a running check as a status, with no buttons", () => {
    const html = render(
      state({ open: [replan({ status: "running", summary: null, changes: [] })] }),
    );
    expect(html).toContain('role="status"');
    expect(text(html)).toContain("Checking the plan against how Course 1 went");
    expect(html).not.toContain("<button");
  });

  it("lists each change with its heading and reason, then Accept all and Dismiss", () => {
    const t = text(render(state({ open: [replan()] })));
    expect(t).toContain("3 suggested changes");
    expect(t).toContain("Literal types stayed weak.");
    expect(t).toContain("Insert after Course 1: Literal types");
    expect(t).toContain("Edit Course 3: Generics");
    expect(t).toContain("Remove Course 4: Basics again");
    expect(t).toContain("Why: Literal types scored below 0.6.");
    expect(t).toContain("Why: Already mastered.");
    expect(t).toContain("Accept all");
    expect(t).toContain("Dismiss");
  });

  it("shows an edit as the current value struck through and the new one", () => {
    const html = render(state({ open: [replan()] }));
    expect(html).toContain("<del");
    expect(text(html)).toContain("8 h becomes to 10 h");
    expect(text(html)).toContain("Generics becomes to Generics in depth");
  });

  it("says No changes needed and offers only Close check", () => {
    const t = text(render(state({ open: [replan({ changes: [] })] })));
    expect(t).toContain("No changes needed");
    expect(t).toContain("Close check");
    expect(t).not.toContain("Accept all");
  });

  it("notes a decided check when nothing is open", () => {
    const t = text(render(state({ decided: { position: 2, status: "dismissed" } })));
    expect(t).toContain("The check after Course 2 was dismissed.");
  });

  it("writes no dashes", () => {
    const html = render(
      state({
        open: [replan(), replan({ id: "r2", changes: [] })],
        offer: { course: course({ id: "c1", position: 1 }), lastError: "x" },
      }),
    );
    expect(text(html)).not.toMatch(DASHES);
  });
});

describe("CourseOutline", () => {
  it("shows objectives, hours and why-here for a drafted course", () => {
    const t = text(
      renderToStaticMarkup(
        createElement(CourseOutline, {
          course: { objectives: ["Model a domain"], hours: 8, whyHere: "Narrowing comes next." },
        }),
      ),
    );
    expect(t).toBe("You will be able to Model a domain About 8 h Narrowing comes next.");
  });

  it("renders nothing for a course typed by hand", () => {
    const html = renderToStaticMarkup(
      createElement(CourseOutline, { course: { objectives: null, hours: null, whyHere: null } }),
    );
    expect(html).toBe("");
  });
});
