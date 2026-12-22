import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LearningList } from "@/components/learn/learning-list";
import { awaitsProject } from "@/components/programs/program-courses";
import { CourseProject, projectLinkLabel, storiesLine } from "@/components/programs/course-project";
import type { ProjectSummary } from "@/lib/project-view";
import type { BuildingItem, LearnHub } from "@/server/services/learn";

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const project = (over: Partial<ProjectSummary> = {}): ProjectSummary => ({
  courseId: "c2",
  programId: "p1",
  kind: "course",
  state: "brief-ready",
  title: "Shape sorter",
  difficulty: "junior",
  requiredMet: 0,
  requiredTotal: 4,
  unviewedReview: false,
  href: "/programs/p1/courses/c2/project",
  ...over,
});

const render = (p: ProjectSummary, locked = false) =>
  renderToStaticMarkup(createElement(CourseProject, { project: p, position: 2, locked }));

describe("CourseProject", () => {
  it("shows the kind, title, difficulty, status and a link to the project page", () => {
    const html = render(project());
    const t = text(html);
    expect(t).toContain("Course project");
    expect(t).toContain("Shape sorter");
    expect(t).toContain("Junior");
    expect(t).toContain("Brief ready");
    expect(html).toContain('href="/programs/p1/courses/c2/project"');
    expect(t).toContain("Open project for course 2");
  });

  it("highlights a capstone", () => {
    const html = render(project({ kind: "capstone", difficulty: "intermediate" }));
    expect(text(html)).toContain("Capstone project");
    expect(html).toContain("ring-primary/45");
    expect(render(project())).not.toContain("ring-primary/45");
  });

  it("counts required stories once a review has counted them", () => {
    expect(text(render(project({ state: "not-yet", requiredMet: 2 })))).toContain(
      "2 of 4 required stories met",
    );
    expect(storiesLine(project())).toBeNull();
    expect(storiesLine(project({ state: "met", requiredMet: 4 }))).toBe(
      "4 of 4 required stories met",
    );
  });

  it("names the next press in its link", () => {
    expect(projectLinkLabel(project({ state: "no-brief" }))).toBe("Get the brief");
    expect(projectLinkLabel(project({ state: "not-yet" }))).toBe("Improve solution");
    expect(projectLinkLabel(project({ state: "review-failed" }))).toBe("Try again");
    expect(projectLinkLabel(project({ state: "met", unviewedReview: true }))).toBe("Open review");
    expect(text(render(project({ state: "met", unviewedReview: true })))).toContain("Review ready");
  });

  it("shows what is coming on a locked course, with no link or status", () => {
    const html = render(project({ state: "no-brief", title: null }), true);
    expect(html).not.toContain("<a ");
    expect(text(html)).toContain("Opens with the course.");
    expect(text(html)).not.toContain("No brief");
  });

  it("writes no dashes", () => {
    const states = [
      "no-brief",
      "generating",
      "brief-failed",
      "brief-ready",
      "in-review",
      "review-failed",
      "not-yet",
      "met",
    ] as const;
    for (const state of states) {
      expect(text(render(project({ state, kind: "capstone" })))).not.toMatch(DASHES);
    }
  });
});

describe("awaitsProject", () => {
  const progress = { moduleCount: 2, masteredCount: 2, label: null, status: "Mastered" };
  it("is true only for a fully mastered course in progress whose project is not Met", () => {
    expect(awaitsProject({ state: "in-progress", progress, project: project() })).toBe(true);
    expect(awaitsProject({ state: "in-progress", progress, project: project({ state: "met" }) })).toBe(false);
    expect(
      awaitsProject({ state: "in-progress", progress: { ...progress, masteredCount: 1 }, project: project() }),
    ).toBe(false);
    expect(awaitsProject({ state: "completed", progress, project: project() })).toBe(false);
    expect(awaitsProject({ state: "in-progress", progress, project: undefined })).toBe(false);
  });
});

describe("Being built: project items", () => {
  const hub = (building: BuildingItem[]): LearnHub => ({
    items: [],
    building,
    suggestions: [],
    counts: { all: 0, programs: 0, topics: 0 },
  });
  const renderStrip = (building: BuildingItem[]) =>
    renderToStaticMarkup(
      createElement(LearningList, { hub: hub(building), show: "all", packs: null }),
    );

  it("links each project item by href and names it as a project", () => {
    const html = renderStrip([
      {
        kind: "project",
        title: "Shape sorter",
        href: "/programs/p1/courses/c2/project",
        phase: "generating",
        detail: "Reviewing your solution",
        programTitle: "TypeScript",
      },
      {
        kind: "project",
        title: "Typed API",
        href: "/programs/p1/courses/c5/project",
        phase: "needs-attention",
        detail: "Project review could not finish",
        programTitle: "TypeScript",
      },
    ]);
    expect(html).toContain('href="/programs/p1/courses/c2/project"');
    expect(html).toContain('href="/programs/p1/courses/c5/project"');
    const t = text(html);
    expect(t).toContain("Working: Reviewing your solution");
    expect(t).toContain("Needs attention: Project review could not finish");
    // The tag is left out when the detail already names the project.
    expect(html.match(/text-ink-muted">Project</g)?.length ?? 0).toBe(1);
  });
});
