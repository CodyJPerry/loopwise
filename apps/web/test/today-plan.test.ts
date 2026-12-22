import { describe, expect, it } from "vitest";
import type { PlanCompanion } from "@/lib/companion";
import type { TodayProject } from "@/lib/project-view";
import {
  COMPANION_ACTIVE_DAYS,
  dayLabel,
  hasLearning,
  MAX_WATCH_STEPS,
  pickProject,
  planToday,
  type PlanDraft,
  type PlanReplan,
  type PlanStartableCourse,
  type PlanTodayInput,
  type PlanTopic,
  type TodayStep,
} from "@/lib/today-plan";

// Saturday 13 December 2025, 19:30 UTC.
const now = new Date("2025-12-13T19:30:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

const topic = (over: Partial<PlanTopic> = {}): PlanTopic => ({
  topicId: "t1",
  title: "Closures",
  lastActiveAt: hoursAgo(3),
  moduleId: "m1",
  modulePosition: 1,
  moduleCount: 7,
  moduleTitle: "Where variables live",
  step: {
    kind: "practise",
    status: "1 of 3 concepts ready; next: practise Block scope",
    action: "Continue practising",
    href: "/topics/t1/modules/m1#section-2",
  },
  retakeAvailableAt: null,
  ...over,
});

const review = (over: Partial<PlanTodayInput["review"]> = {}): PlanTodayInput["review"] => ({
  dueCount: 0,
  estimatedMinutes: 0,
  openSessionId: null,
  nextDueAt: null,
  enrolledCount: 0,
  ...over,
});

const input = (over: Partial<PlanTodayInput> = {}): PlanTodayInput => ({
  now,
  timezone: "UTC",
  review: review(),
  needsWork: [],
  topics: [],
  ...over,
});

const needsWork = (name: string, moduleId = "m1") => ({
  conceptName: name,
  topicId: "t1",
  topicTitle: "Closures",
  moduleId,
  moduleTitle: moduleId === "m1" ? "Where variables live" : "Scope chains",
});

const course = (over: Partial<PlanStartableCourse> = {}): PlanStartableCourse => ({
  programId: "p1",
  programTitle: "JavaScript",
  courseId: "c2",
  position: 2,
  courseCount: 4,
  title: "Functions",
  ...over,
});

const kinds = (steps: TodayStep[]) => steps.map((s) => s.kind);

describe("planToday: empty and caught up", () => {
  it("points only to Learn when there is nothing at all", () => {
    const plan = planToday(input());
    expect(kinds(plan.steps)).toEqual(["add-topic"]);
    expect(plan.headline).toBe("Nothing on the agenda yet.");
    expect(plan.subline).toMatch(/in Learn, and its first steps land here\.$/);
    expect(hasLearning(input())).toBe(false);
    expect(plan.totalMinutes).toBe(0);
    expect(plan.caughtUp).toBe(true);
    expect(plan.steps[0]).toMatchObject({
      title: "Nothing on the agenda yet",
      href: "/learn",
      actionLabel: "Add something to learn",
      minutes: 0,
    });
  });

  it("says all caught up, with the next review day, when topics exist but nothing is due", () => {
    const plan = planToday(
      input({
        review: review({ enrolledCount: 6, nextDueAt: new Date("2025-12-14T10:00:00Z") }),
      }),
    );
    expect(plan.headline).toBe("All caught up.");
    expect(hasLearning(input({ review: review({ enrolledCount: 6 }) }))).toBe(true);
    expect(plan.subline).toBe("Nothing is due. Your next review is tomorrow.");
    expect(kinds(plan.steps)).toEqual(["add-topic"]);
  });

  it("handles caught up with no scheduled review", () => {
    const plan = planToday(input({ review: review({ enrolledCount: 3 }) }));
    expect(plan.subline).toBe("Nothing is due. Start something new in Learn to keep going.");
  });
});

describe("planToday: single sources", () => {
  it("plans review only", () => {
    const plan = planToday(input({ review: review({ dueCount: 6, estimatedMinutes: 9 }) }));
    expect(kinds(plan.steps)).toEqual(["review"]);
    expect(plan.headline).toBe("About 9 minutes on the agenda.");
    expect(plan.subline).toBe("A short review keeps what you have learned from fading.");
    expect(plan.steps[0]).toMatchObject({
      title: "Review 6 concepts",
      minutes: 9,
      href: "/review",
      actionLabel: "Start",
    });
    expect(plan.totalMinutes).toBe(9);
  });

  it("resumes an open review session even when nothing new is due", () => {
    const plan = planToday(
      input({ review: review({ openSessionId: "s1", estimatedMinutes: 4, dueCount: 0 }) }),
    );
    expect(plan.steps[0]).toMatchObject({
      title: "Finish your review",
      href: "/review?session=s1",
      actionLabel: "Resume",
      minutes: 4,
    });
  });

  it("never shows zero minutes for a review", () => {
    const plan = planToday(input({ review: review({ dueCount: 1, estimatedMinutes: 0 }) }));
    expect(plan.steps[0]!.minutes).toBe(1);
    expect(plan.headline).toBe("About 1 minute on the agenda.");
  });

  it("plans continue only, using the topic's next step", () => {
    const plan = planToday(input({ topics: [topic()] }));
    expect(kinds(plan.steps)).toEqual(["continue"]);
    expect(plan.steps[0]).toMatchObject({
      title: "Practise Where variables live",
      minutes: 10,
      href: "/topics/t1/modules/m1#section-2",
      actionLabel: "Continue practising",
    });
    expect(plan.steps[0]!.detail).toContain("Closures, module 1 of 7");
    expect(plan.subline).toBe("One step forward in Closures.");
  });

  it("plans a refresher only", () => {
    const plan = planToday(input({ needsWork: [needsWork("Block scope")] }));
    expect(kinds(plan.steps)).toEqual(["refresher"]);
    expect(plan.steps[0]).toMatchObject({
      title: "Refresh Where variables live",
      href: "/topics/t1/modules/m1#refresher",
      actionLabel: "Open refresher",
      minutes: 5,
    });
    expect(plan.steps[0]!.detail).toContain("Block scope needs work in Closures");
  });
});

describe("planToday: ordering and limits", () => {
  const all = planToday(
    input({
      review: review({ dueCount: 6, estimatedMinutes: 9 }),
      topics: [topic()],
      needsWork: [needsWork("Block scope")],
    }),
  );

  it("orders review, then continue, then refresher, at most three", () => {
    expect(kinds(all.steps)).toEqual(["review", "continue", "refresher"]);
    expect(all.steps.length).toBeLessThanOrEqual(3);
    expect(all.totalMinutes).toBe(9 + 10 + 5);
    expect(all.headline).toBe("About 24 minutes on the agenda.");
    expect(all.subline).toBe(
      "Review first while it is cheap, then one step forward in Closures, then a refresher.",
    );
  });

  it("gives every actionable step exactly one button", () => {
    for (const step of all.steps) {
      expect(step.href).toBeTruthy();
      expect(step.actionLabel).toBeTruthy();
    }
  });

  it("combines review with continue and review with a refresher", () => {
    const a = planToday(
      input({ review: review({ dueCount: 2, estimatedMinutes: 3 }), topics: [topic()] }),
    );
    expect(a.subline).toBe("Review first while it is cheap, then one step forward in Closures.");
    const b = planToday(
      input({
        review: review({ dueCount: 2, estimatedMinutes: 3 }),
        needsWork: [needsWork("Block scope")],
      }),
    );
    expect(b.subline).toBe("Review first while it is cheap, then a refresher for what slipped.");
    const c = planToday(input({ topics: [topic()], needsWork: [needsWork("Block scope")] }));
    expect(c.subline).toBe("One step forward in Closures, then a refresher.");
  });

  it("picks the most recently active topic", () => {
    const plan = planToday(
      input({
        topics: [
          topic({ topicId: "old", title: "Old topic", lastActiveAt: hoursAgo(72) }),
          topic({ topicId: "new", title: "New topic", lastActiveAt: hoursAgo(1) }),
          topic({ topicId: "mid", title: "Mid topic", lastActiveAt: hoursAgo(24) }),
        ],
      }),
    );
    expect(plan.steps[0]!.detail).toContain("New topic, module 1 of 7");
    expect(plan.subline).toBe("One step forward in New topic.");
  });

  it("refreshes the module with the most needs-work concepts and names them", () => {
    const plan = planToday(
      input({
        needsWork: [
          needsWork("Hoisting", "m2"),
          needsWork("Block scope", "m1"),
          needsWork("Closure", "m1"),
          needsWork("Scope chain", "m1"),
        ],
      }),
    );
    expect(plan.steps[0]!.title).toBe("Refresh Where variables live");
    expect(plan.steps[0]!.detail).toContain("Block scope, Closure and 1 more need work");
  });
});

describe("planToday: cooling down", () => {
  const cooling = topic({
    step: {
      kind: "wait-retake",
      status: "Not Yet: retake opens in 5 h, 0 of 2 prescription done",
      action: "See what is left",
      href: "/topics/t1/modules/m1#section-3",
    },
    retakeAvailableAt: new Date(now.getTime() + 5 * 3_600_000),
  });

  it("says when the retake opens and has no button", () => {
    const plan = planToday(input({ topics: [cooling] }));
    const step = plan.steps[0]!;
    expect(step).toMatchObject({
      kind: "continue",
      title: "Retake opens in 5 h",
      minutes: 0,
      href: null,
      actionLabel: null,
    });
    expect(plan.headline).toBe("All caught up for now.");
    expect(plan.totalMinutes).toBe(0);
    expect(kinds(plan.steps)).toEqual(["continue", "add-topic"]);
  });

  it("still plans a review that is due while a retake cools down", () => {
    const plan = planToday(
      input({ review: review({ dueCount: 3, estimatedMinutes: 5 }), topics: [cooling] }),
    );
    expect(kinds(plan.steps)).toEqual(["review", "continue"]);
    expect(plan.headline).toBe("About 5 minutes on the agenda.");
    expect(plan.steps[1]!.href).toBeNull();
  });

  it("prefers another topic that has something to press over a cooling one", () => {
    const plan = planToday(
      input({
        topics: [
          { ...cooling, lastActiveAt: hoursAgo(1) },
          topic({ topicId: "t2", title: "Python", lastActiveAt: hoursAgo(10) }),
        ],
      }),
    );
    expect(plan.steps[0]!.detail).toContain("Python");
    expect(plan.steps[0]!.href).not.toBeNull();
  });

  it("offers the button once the cooldown is over", () => {
    const open = { ...cooling, retakeAvailableAt: new Date(now.getTime() - 60_000) };
    const plan = planToday(input({ topics: [open] }));
    expect(plan.steps[0]).toMatchObject({ href: "/topics/t1/modules/m1#section-3" });
  });
});

describe("planToday: a retake whose time is stale or missing", () => {
  const waitRetake = (retakeAvailableAt: Date | null) =>
    topic({
      step: {
        kind: "wait-retake",
        status: "Not Yet: retake open, 0 of 2 prescription done",
        action: "See what is left",
        href: "/topics/t1/modules/m1#section-3",
      },
      retakeAvailableAt,
    });

  it("turns a retake whose time has passed into an actionable step with minutes", () => {
    const plan = planToday(input({ topics: [waitRetake(new Date(now.getTime() - 60_000))] }));
    expect(plan.steps[0]).toMatchObject({
      kind: "continue",
      title: "Get ready to retake the Where variables live assessment",
      minutes: 10,
      href: "/topics/t1/modules/m1#section-3",
      actionLabel: "See what is left",
    });
    expect(plan.headline).toBe("About 10 minutes on the agenda.");
    expect(plan.caughtUp).toBe(false);
  });

  it("never shows a button for a wait-retake with no open time", () => {
    const plan = planToday(input({ topics: [waitRetake(null)] }));
    expect(plan.steps[0]).toMatchObject({
      title: "Your retake is not open yet",
      minutes: 0,
      href: null,
      actionLabel: null,
    });
    expect(plan.totalMinutes).toBe(0);
  });
});

describe("planToday: topics with no current module", () => {
  const pending = (status: "generating" | "needs-sources" | "needs-map" | "failed") => ({
    topicId: "t9",
    title: "Closures",
    lastActiveAt: hoursAgo(2),
    status,
  });

  it("says a generating topic is being prepared, with no button and no caught-up claim", () => {
    const plan = planToday(input({ pending: [pending("generating")] }));
    expect(plan.steps[0]).toMatchObject({
      kind: "continue",
      title: "Closures is being prepared",
      minutes: 0,
      href: null,
      actionLabel: null,
    });
    expect(plan.headline).toBe("Getting things ready.");
    expect(plan.headline).not.toMatch(/caught up/i);
    expect(plan.subline).not.toMatch(/Nothing is due/);
    expect(plan.caughtUp).toBe(false);
  });

  it.each([
    ["needs-sources", "Add a source to Closures", 3],
    ["needs-map", "Build the path for Closures", 2],
    ["failed", "Try Closures again", 2],
  ] as const)("gives a %s topic one button to open it", (status, title, minutes) => {
    const plan = planToday(input({ pending: [pending(status)] }));
    expect(plan.steps[0]).toMatchObject({
      title,
      minutes,
      href: "/topics/t9",
      actionLabel: "Open topic",
    });
    expect(plan.headline).toBe(`About ${minutes} minutes on the agenda.`);
    expect(plan.caughtUp).toBe(false);
  });

  it("lets a topic with a next step win, and a due review still comes first", () => {
    const plan = planToday(
      input({
        review: review({ dueCount: 2, estimatedMinutes: 3 }),
        topics: [topic()],
        pending: [pending("generating")],
      }),
    );
    expect(kinds(plan.steps)).toEqual(["review", "continue"]);
    expect(plan.steps[1]!.title).toBe("Practise Where variables live");
  });

  it("shows the most recently active pending topic", () => {
    const plan = planToday(
      input({
        pending: [
          { ...pending("needs-map"), topicId: "old", title: "Old", lastActiveAt: hoursAgo(50) },
          { ...pending("needs-map"), topicId: "new", title: "New", lastActiveAt: hoursAgo(1) },
        ],
      }),
    );
    expect(plan.steps[0]!.title).toBe("Build the path for New");
  });

  it("keeps copy free of dashes and the word fail", () => {
    for (const status of ["generating", "needs-sources", "needs-map", "failed"] as const) {
      const text = JSON.stringify(planToday(input({ pending: [pending(status)] })));
      expect(text).not.toMatch(/[\u2013\u2014]/);
      expect(text.toLowerCase()).not.toMatch(/\bfail/);
    }
  });
});

describe("planToday: step kinds", () => {
  it.each([
    ["study", "Study Where variables live", 12],
    ["assess", "Take the Where variables live assessment", 20],
    ["resume-assessment", "Finish the Where variables live assessment", 15],
    ["retake", "Retake the Where variables live assessment", 20],
    ["prescription", "Work through your Where variables live prescription", 10],
  ] as const)("titles and times a %s step", (kind, title, minutes) => {
    const plan = planToday(
      input({ topics: [topic({ step: { kind, status: "s", action: "Go", href: "/go" } })] }),
    );
    expect(plan.steps[0]).toMatchObject({ title, minutes, href: "/go", actionLabel: "Go" });
  });
});

describe("planToday: a lesson to read", () => {
  const lessonTopic = (over: Partial<PlanTopic> = {}) =>
    topic({
      step: {
        kind: "read",
        status: "Lesson 2 of 4: Terminal vs Node",
        action: "Read lesson",
        href: "/topics/t1/modules/m1/lessons/2",
        lesson: { position: 2, title: "Terminal vs Node", count: 4, minutes: 8 },
      },
      ...over,
    });

  it("names the lesson and takes its minutes from the lesson", () => {
    const plan = planToday(input({ topics: [lessonTopic()] }));
    expect(plan.steps[0]).toEqual({
      kind: "continue",
      title: "Read Lesson 2: Terminal vs Node",
      detail: "Closures, module 1 of 7. Lesson 2 of 4: Terminal vs Node.",
      minutes: 8,
      href: "/topics/t1/modules/m1/lessons/2",
      actionLabel: "Read lesson",
    });
    expect(plan.totalMinutes).toBe(8);
    expect(plan.headline).toBe("About 8 minutes on the agenda.");
  });

  it("falls back to a one minute look at the module when no lesson can be opened", () => {
    const plan = planToday(
      input({
        topics: [
          lessonTopic({
            step: {
              kind: "read",
              status: "Lessons are being written",
              action: "Open the lessons",
              href: "/topics/t1/modules/m1",
            },
          }),
        ],
      }),
    );
    expect(plan.steps[0]).toMatchObject({
      title: "Open the Where variables live lessons",
      minutes: 1,
      href: "/topics/t1/modules/m1",
      actionLabel: "Open the lessons",
    });
  });

  it("keeps the program label and the dashless copy rules", () => {
    const plan = planToday(
      input({ topics: [lessonTopic({ program: { title: "JavaScript", position: 2, count: 4 } })] }),
    );
    expect(plan.steps[0]!.detail).toBe(
      "JavaScript · Course 2 of 4. Closures, module 1 of 7. Lesson 2 of 4: Terminal vs Node.",
    );
    expect(JSON.stringify(plan)).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("planToday: start a course", () => {
  it("offers the next course as a five minute step with the program and a library hint", () => {
    const plan = planToday(input({ startableCourses: [course()] }));
    expect(plan.steps).toEqual([
      {
        kind: "start-course",
        title: "Start Course 2: Functions",
        detail: "JavaScript · pick sources from your library",
        minutes: 5,
        href: "/programs/p1?start=c2",
        actionLabel: "Start course",
      },
    ]);
    expect(plan.totalMinutes).toBe(5);
    expect(plan.headline).toBe("About 5 minutes on the agenda.");
    expect(plan.subline).toBe("Your next course is ready to start.");
    expect(plan.caughtUp).toBe(false);
  });

  it("goes after review, continue and refresher, and the plan stays at three", () => {
    const plan = planToday(
      input({
        review: review({ dueCount: 3, estimatedMinutes: 4 }),
        topics: [topic()],
        needsWork: [needsWork("Block scope")],
        startableCourses: [course()],
      }),
    );
    expect(kinds(plan.steps)).toEqual(["review", "continue", "refresher"]);
  });

  it("takes the open slot when the plan has fewer than three steps", () => {
    const plan = planToday(
      input({
        review: review({ dueCount: 3, estimatedMinutes: 4 }),
        topics: [topic()],
        startableCourses: [course()],
      }),
    );
    expect(kinds(plan.steps)).toEqual(["review", "continue", "start-course"]);
    expect(plan.totalMinutes).toBe(4 + 10 + 5);
    expect(plan.subline).toBe(
      "Review first while it is cheap, then one step forward in Closures. Then start your next course.",
    );
  });

  it("shows only the first startable course", () => {
    const plan = planToday(
      input({
        startableCourses: [course(), course({ programId: "p2", courseId: "c9", title: "Other" })],
      }),
    );
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]!.href).toBe("/programs/p1?start=c2");
  });

  it("beats the add-topic and caught-up states", () => {
    const plan = planToday(
      input({
        review: review({ enrolledCount: 2, nextDueAt: new Date("2025-12-20Z") }),
        startableCourses: [course()],
      }),
    );
    expect(kinds(plan.steps)).toEqual(["start-course"]);
    expect(plan.caughtUp).toBe(false);
  });

  it("is absent when no course is startable", () => {
    expect(kinds(planToday(input({ topics: [topic()], startableCourses: [] })).steps)).toEqual([
      "continue",
    ]);
  });

  it("names the program and course number in a course topic's continue step", () => {
    const plan = planToday(
      input({ topics: [topic({ program: { title: "JavaScript", position: 2, count: 4 } })] }),
    );
    expect(plan.steps[0]!.detail).toBe(
      "JavaScript · Course 2 of 4. Closures, module 1 of 7. 1 of 3 concepts ready; next: practise Block scope.",
    );
    const plain = planToday(input({ topics: [topic()] }));
    expect(plain.steps[0]!.detail).toBe(
      "Closures, module 1 of 7. 1 of 3 concepts ready; next: practise Block scope.",
    );
  });

  it("keeps the course step free of dashes and the word fail", () => {
    const text = JSON.stringify(
      planToday(
        input({
          topics: [topic({ program: { title: "JavaScript", position: 2, count: 4 } })],
          startableCourses: [course()],
        }),
      ),
    );
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text.toLowerCase()).not.toMatch(/\bfail/);
  });
});

describe("planToday: copy rules", () => {
  it("never uses dashes as punctuation and never says fail", () => {
    const plans = [
      planToday(input()),
      planToday(
        input({ review: review({ enrolledCount: 2, nextDueAt: new Date("2025-12-20Z") }) }),
      ),
      planToday(
        input({
          review: review({ dueCount: 4, estimatedMinutes: 6 }),
          topics: [
            topic({
              step: {
                kind: "wait-retake",
                status: "Not Yet: retake opens in 2 h, 1 of 2 prescription done",
                action: "See what is left",
                href: "/h",
              },
              retakeAvailableAt: new Date(now.getTime() + 2 * 3_600_000),
            }),
          ],
          needsWork: [needsWork("Block scope"), needsWork("Closure")],
        }),
      ),
    ];
    for (const plan of plans) {
      const text = JSON.stringify(plan);
      expect(text).not.toMatch(/[\u2013\u2014]/);
      expect(text.toLowerCase()).not.toMatch(/\bfail/);
    }
  });
});

describe("planToday: watch the next lesson of a course companion", () => {
  const companion = (over: Partial<PlanCompanion> = {}): PlanCompanion => ({
    programId: "cp1",
    programTitle: "AI Agents",
    nextLesson: {
      id: "l3",
      title: "Tool calling",
      url: "https://courses.example/agents/tool-calling/",
      minutes: 12,
      sectionPosition: 2,
    },
    lastActiveAt: hoursAgo(2),
    ...over,
  });
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

  it("offers the next lesson with an external link, its section and its minutes", () => {
    const plan = planToday(input({ companions: [companion()] }));
    expect(kinds(plan.steps)).toEqual(["watch-lesson"]);
    expect(plan.steps[0]).toEqual({
      kind: "watch-lesson",
      title: "Watch next: Tool calling",
      detail: "AI Agents · Section 2",
      minutes: 12,
      href: "https://courses.example/agents/tool-calling/",
      actionLabel: "Watch",
      watch: { lessonId: "l3", lessonTitle: "Tool calling" },
    });
    expect(plan.headline).toBe("About 12 minutes on the agenda.");
    expect(plan.subline).toBe("The next lesson of your course is ready to watch.");
    expect(plan.caughtUp).toBe(false);
  });

  it("comes after review, continue, refresher and start-course, without displacing them", () => {
    const plan = planToday(
      input({
        review: review({ dueCount: 2, estimatedMinutes: 3 }),
        topics: [topic()],
        needsWork: [needsWork("Block scope")],
        startableCourses: [course()],
        companions: [companion()],
      }),
    );
    expect(kinds(plan.steps)).toEqual(["review", "continue", "refresher", "watch-lesson"]);
    expect(plan.subline).toMatch(/ Then watch the next lesson\.$/);

    const withCourse = planToday(input({ startableCourses: [course()], companions: [companion()] }));
    expect(kinds(withCourse.steps)).toEqual(["start-course", "watch-lesson"]);
    expect(withCourse.subline).toBe(
      "Your next course is ready to start. Then watch the next lesson.",
    );
  });

  it(`shows at most ${MAX_WATCH_STEPS}, one per program, most recently touched first`, () => {
    const plan = planToday(
      input({
        companions: [
          companion({ programId: "a", programTitle: "A", lastActiveAt: hoursAgo(30) }),
          companion({ programId: "b", programTitle: "B", lastActiveAt: hoursAgo(1) }),
          companion({ programId: "c", programTitle: "C", lastActiveAt: hoursAgo(5) }),
        ],
      }),
    );
    expect(plan.steps.map((s) => s.detail)).toEqual(["B · Section 2", "C · Section 2"]);
  });

  it(`skips programs untouched for ${COMPANION_ACTIVE_DAYS} days, unless it is the only one`, () => {
    const stale = companion({ programId: "old", lastActiveAt: daysAgo(COMPANION_ACTIVE_DAYS + 1) });
    const fresh = companion({ programId: "new", programTitle: "Fresh", lastActiveAt: daysAgo(1) });
    expect(planToday(input({ companions: [stale, fresh] })).steps.map((s) => s.detail)).toEqual([
      "Fresh · Section 2",
    ]);
    expect(kinds(planToday(input({ companions: [stale] })).steps)).toEqual(["watch-lesson"]);
  });

  it("gives no step for a program with every lesson watched", () => {
    const done = companion({ nextLesson: null });
    const plan = planToday(input({ companions: [done] }));
    expect(kinds(plan.steps)).not.toContain("watch-lesson");
    // The program still counts as learning set up, so Today does not say there is nothing at all.
    expect(hasLearning(input({ companions: [done] }))).toBe(true);
    expect(plan.headline).not.toBe("Nothing on the agenda yet.");
  });

  it("keeps a lesson with unknown length on the agenda, and a waiting step beside it", () => {
    const unknown = companion({ nextLesson: { ...companion().nextLesson!, minutes: null } });
    const plan = planToday(input({ companions: [unknown] }));
    expect(plan.steps[0]).toMatchObject({ kind: "watch-lesson", minutes: 0 });
    expect(plan.headline).toBe("A lesson to watch is on the agenda.");

    const cooling = topic({
      step: { kind: "wait-retake", status: "Not Yet", action: "See what is left", href: "/h" },
      retakeAvailableAt: new Date(now.getTime() + 5 * 3_600_000),
    });
    const both = planToday(input({ topics: [cooling], companions: [companion()] }));
    expect(kinds(both.steps)).toEqual(["continue", "watch-lesson"]);
    expect(both.steps[0]!.href).toBeNull();
  });

  it("names a ready companion section as a section to study, with no library pick", () => {
    const plan = planToday(
      input({ startableCourses: [course({ companion: true, position: 1, title: "Foundations" })] }),
    );
    expect(plan.steps[0]).toMatchObject({
      kind: "start-course",
      title: "Start Section 1: Foundations",
      detail: "JavaScript · every lesson watched, ready to study",
      actionLabel: "Start section",
    });
    expect(plan.subline).toBe("Your next section is ready to study.");
    const withWatch = planToday(
      input({
        startableCourses: [course({ companion: true })],
        companions: [companion()],
      }),
    );
    expect(withWatch.subline).toBe("Your next section is ready to study. Then watch the next lesson.");
  });

  it("leaves every plan without companions exactly as before", () => {
    const base = input({ review: review({ dueCount: 2, estimatedMinutes: 3 }), topics: [topic()] });
    expect(planToday({ ...base, companions: [] })).toEqual(planToday(base));
  });

  it("writes no dashes", () => {
    const text = JSON.stringify(planToday(input({ companions: [companion()] })));
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("planToday: program drafts and plan checks", () => {
  const draft = (over: Partial<PlanDraft> = {}): PlanDraft => ({
    draftId: "d1",
    subject: "machine-learning",
    title: "Machine learning for engineers",
    ...over,
  });
  const replan = (over: Partial<PlanReplan> = {}): PlanReplan => ({
    replanId: "r1",
    programId: "p1",
    programTitle: "JavaScript",
    changeCount: 2,
    ...over,
  });
  const companion: PlanCompanion = {
    programId: "cp1",
    programTitle: "AI Agents",
    nextLesson: {
      id: "l3",
      title: "Tool calling",
      url: "https://courses.example/agents/tool-calling/",
      minutes: 12,
      sectionPosition: 2,
    },
    lastActiveAt: hoursAgo(2),
  };

  it("offers a ready draft for review on its draft page", () => {
    const plan = planToday(input({ drafts: [draft()] }));
    expect(plan.steps).toEqual([
      {
        kind: "review-draft",
        title: "Review your machine learning program draft",
        detail:
          "Machine learning for engineers is drafted. Check the goal, the courses and their sources, then create the program.",
        minutes: 10,
        href: "/programs/drafts/d1",
        actionLabel: "Review draft",
      },
    ]);
    expect(plan.subline).toBe("Your program draft is ready to review.");
    expect(plan.caughtUp).toBe(false);
  });

  it("leaves the title out of the detail when the draft has none", () => {
    const [step] = planToday(input({ drafts: [draft({ title: null })] })).steps;
    expect(step?.detail).toBe("Check the goal, the courses and their sources, then create the program.");
  });

  it("offers a ready plan check on the program page, with its change count", () => {
    const plan = planToday(input({ replans: [replan()] }));
    expect(plan.steps).toEqual([
      {
        kind: "review-replan",
        title: "Suggested changes to JavaScript",
        detail: "2 changes to the courses you have not started, from how your last course went.",
        minutes: 3,
        href: "/programs/p1#plan-check",
        actionLabel: "Review changes",
      },
    ]);
    expect(plan.subline).toBe("The suggested plan changes are ready to review.");
  });

  it("says when a check found nothing to change", () => {
    const [step] = planToday(input({ replans: [replan({ changeCount: 0 })] })).steps;
    expect(step).toMatchObject({
      kind: "review-replan",
      title: "JavaScript: no changes needed",
      minutes: 1,
      actionLabel: "Open check",
    });
  });

  it("offers only the first draft and the first check", () => {
    const plan = planToday(
      input({
        drafts: [draft(), draft({ draftId: "d2" })],
        replans: [replan(), replan({ replanId: "r2", programId: "p2" })],
      }),
    );
    expect(kinds(plan.steps)).toEqual(["review-draft", "review-replan"]);
    expect(plan.steps[1]?.href).toBe("/programs/p1#plan-check");
    expect(plan.subline).toBe(
      "Your program draft and the suggested plan changes are ready to review.",
    );
  });

  it("comes after start-course and before watch-lesson", () => {
    const plan = planToday(
      input({
        startableCourses: [course()],
        drafts: [draft()],
        replans: [replan()],
        companions: [companion],
      }),
    );
    expect(kinds(plan.steps)).toEqual([
      "start-course",
      "review-draft",
      "review-replan",
      "watch-lesson",
    ]);
    expect(plan.subline).toBe(
      "Your next course is ready to start. Then review your program draft and the suggested plan changes. Then watch the next lesson.",
    );
  });

  it("stays inside the three-step cap, behind learning steps", () => {
    const plan = planToday(
      input({
        review: review({ dueCount: 2, estimatedMinutes: 3 }),
        topics: [topic()],
        drafts: [draft()],
        replans: [replan()],
      }),
    );
    expect(kinds(plan.steps)).toEqual(["review", "continue", "review-draft"]);
    expect(plan.subline).toBe(
      "Review first while it is cheap, then one step forward in Closures. Then review your program draft.",
    );
  });

  it("leaves every plan without drafts or checks exactly as before", () => {
    const base = input({
      review: review({ dueCount: 2, estimatedMinutes: 3 }),
      topics: [topic()],
      startableCourses: [course()],
    });
    expect(planToday({ ...base, drafts: [], replans: [] })).toEqual(planToday(base));
  });

  it("writes no dashes", () => {
    const text = JSON.stringify(
      planToday(input({ drafts: [draft()], replans: [replan(), replan({ changeCount: 0 })] })),
    );
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("planToday: course projects", () => {
  const project = (over: Partial<TodayProject> = {}): TodayProject => ({
    courseId: "c1",
    programId: "p1",
    programTitle: "TypeScript",
    courseTitle: "Unions and narrowing",
    kind: "course",
    state: "brief-ready",
    title: "Shape sorter",
    requiredMet: 0,
    requiredTotal: 4,
    unviewedReview: false,
    modulesMastered: false,
    hasTopic: true,
    lastActiveAt: hoursAgo(5),
    href: "/programs/p1/courses/c1/project",
    companionFinal: false,
    ...over,
  });
  const busy = {
    review: review({ dueCount: 2, estimatedMinutes: 3 }),
    topics: [topic()],
    needsWork: [needsWork("Hoisting")],
  };

  it("offers a project in progress after the plan check, linking to the project page", () => {
    const plan = planToday(input({ projects: [project()] }));
    expect(plan.steps).toEqual([
      {
        kind: "project",
        title: "Build your course project: Shape sorter",
        detail: "TypeScript · Unions and narrowing. Your brief is ready.",
        minutes: 30,
        href: "/programs/p1/courses/c1/project",
        actionLabel: "Open project",
      },
    ]);
    expect(plan.subline).toBe("Your project is ready to work on.");
  });

  it("names a capstone as the capstone", () => {
    const [step] = planToday(input({ projects: [project({ kind: "capstone", title: "Typed API" })] })).steps;
    expect(step?.title).toBe("Work on your capstone: Typed API");
  });

  it("falls back to the course title before a brief exists", () => {
    const [step] = planToday(
      input({ projects: [project({ state: "no-brief", title: null, modulesMastered: true })] }),
    ).steps;
    expect(step).toMatchObject({
      title: "Build your course project: Unions and narrowing",
      detail:
        "TypeScript · Unions and narrowing. Every module is mastered; the project is what opens the next course. Get the project brief to start.",
      actionLabel: "Open project",
    });
  });

  it("counts required stories on a Not Yet project and offers to improve it", () => {
    const [step] = planToday(
      input({ projects: [project({ state: "not-yet", requiredMet: 2, requiredTotal: 4 })] }),
    ).steps;
    expect(step).toMatchObject({
      detail: "TypeScript · Unions and narrowing. Not Yet: 2 of 4 required stories met. Improve your solution and resubmit.",
      actionLabel: "Improve solution",
    });
  });

  it("offers an unopened review, Met or Not Yet", () => {
    const met = planToday(input({ projects: [project({ state: "met", unviewedReview: true })] }));
    expect(met.steps[0]).toMatchObject({
      kind: "project",
      title: "Your project review is ready: Shape sorter",
      detail: "TypeScript · Unions and narrowing. Met: all required stories.",
      minutes: 5,
      actionLabel: "Open review",
    });
    expect(met.subline).toBe("Your project review is ready.");
    const notYet = planToday(
      input({ projects: [project({ state: "not-yet", unviewedReview: true, requiredMet: 1 })] }),
    );
    expect(notYet.steps[0]?.detail).toBe(
      "TypeScript · Unions and narrowing. Not Yet: 1 of 4 required stories met. See what to improve, then resubmit.",
    );
  });

  it("offers nothing while a brief is written or a review runs, or once a project is Met", () => {
    for (const state of ["generating", "in-review", "met"] as const) {
      const plan = planToday(input({ projects: [project({ state, modulesMastered: true })] }));
      expect(kinds(plan.steps)).toEqual(["add-topic"]);
    }
  });

  it("offers a failed brief or review for another try", () => {
    const brief = planToday(input({ projects: [project({ state: "brief-failed" })] })).steps[0];
    expect(brief?.detail).toBe(
      "TypeScript · Unions and narrowing. The brief could not be written; open the project to try again.",
    );
    const reviewStep = planToday(input({ projects: [project({ state: "review-failed" })] })).steps[0];
    expect(reviewStep?.detail).toBe(
      "TypeScript · Unions and narrowing. The last review could not finish; open the project to try again.",
    );
  });

  it("ranks a blocking project right after review, ahead of continue and refresher", () => {
    const plan = planToday(input({ ...busy, projects: [project({ modulesMastered: true })] }));
    expect(kinds(plan.steps)).toEqual(["review", "project", "continue"]);
    expect(plan.subline).toBe(
      "Review first while it is cheap, then one step forward in Closures. Your project is what opens the next course.",
    );
  });

  it("drops a project that is not blocking on a busy day, inside the three-step cap", () => {
    const plan = planToday(input({ ...busy, projects: [project()] }));
    expect(kinds(plan.steps)).toEqual(["review", "continue", "refresher"]);
    expect(plan.subline).toBe(
      "Review first while it is cheap, then one step forward in Closures, then a refresher.",
    );
  });

  it("puts a late project after the plan check and before watching, and still caps at three", () => {
    const plan = planToday(
      input({
        startableCourses: [course()],
        replans: [{ replanId: "r1", programId: "p1", programTitle: "JavaScript", changeCount: 1 }],
        projects: [project()],
        companions: [
          {
            programId: "cp1",
            programTitle: "AI Agents",
            nextLesson: { id: "l3", title: "Tool calling", url: "https://courses.example/a/", minutes: 12, sectionPosition: 2 },
            lastActiveAt: hoursAgo(2),
          },
        ],
      }),
    );
    expect(kinds(plan.steps)).toEqual(["start-course", "review-replan", "project", "watch-lesson"]);
    expect(plan.subline).toBe(
      "Your next course is ready to start. Then review the suggested plan changes. Then work on your project. Then watch the next lesson.",
    );
  });

  it("says a blocking capstone completes the program", () => {
    const plan = planToday(
      input({ projects: [project({ kind: "capstone", title: "Typed API", modulesMastered: true })] }),
    );
    expect(plan.steps[0]?.detail).toBe(
      "TypeScript · Unions and narrowing. Every module is mastered; the capstone is what completes the program. Your brief is ready.",
    );
    expect(plan.subline).toBe("Your capstone is what completes the program.");
  });

  it("shows at most one project step", () => {
    const plan = planToday(
      input({
        projects: [
          project({ courseId: "c1", modulesMastered: true }),
          project({ courseId: "c2", state: "met", unviewedReview: true }),
          project({ courseId: "c3", state: "not-yet" }),
        ],
      }),
    );
    expect(plan.steps.filter((s) => s.kind === "project")).toHaveLength(1);
  });

  it("keeps the blocking project over another project's unopened review", () => {
    const pick = pickProject([
      project({ courseId: "c1", modulesMastered: true, lastActiveAt: hoursAgo(9) }),
      project({ courseId: "c2", state: "met", unviewedReview: true, lastActiveAt: hoursAgo(1) }),
    ]);
    expect(pick).toMatchObject({ slot: "early", review: false, project: { courseId: "c1" } });
  });

  it("lets the blocking project's own review stand in for it, still right after review", () => {
    const projects = [
      project({ modulesMastered: true, state: "not-yet", unviewedReview: true, requiredMet: 3 }),
    ];
    expect(pickProject(projects)).toMatchObject({ slot: "early", review: true });
    const plan = planToday(input({ ...busy, projects }));
    expect(kinds(plan.steps)).toEqual(["review", "project", "continue"]);
    expect(plan.steps[1]?.title).toBe("Your project review is ready: Shape sorter");
    expect(plan.subline).toBe(
      "Review first while it is cheap, then one step forward in Closures. Your project review is ready, and it decides whether the course is done.",
    );
  });

  it("prefers the most recent of several blocking or workable projects", () => {
    const older = project({ courseId: "c1", lastActiveAt: hoursAgo(30) });
    const newer = project({ courseId: "c2", lastActiveAt: hoursAgo(2) });
    expect(pickProject([older, newer])?.project.courseId).toBe("c2");
    expect(
      pickProject([
        { ...older, modulesMastered: true },
        { ...newer, modulesMastered: true },
      ])?.project.courseId,
    ).toBe("c2");
  });

  it("never treats a course with no topic and no brief as a blocking project", () => {
    const topicless = project({ hasTopic: false, modulesMastered: true, state: "no-brief", title: null });
    expect(pickProject([topicless])).toBeNull();
    const plan = planToday(input({ ...busy, startableCourses: [course()], projects: [topicless] }));
    expect(kinds(plan.steps)).toEqual(["review", "continue", "refresher"]);
  });

  it("names a blocking project first when no review comes before it", () => {
    const plan = planToday(input({ topics: [topic()], projects: [project({ modulesMastered: true })] }));
    expect(kinds(plan.steps)).toEqual(["project", "continue"]);
    expect(plan.subline).toBe(
      "Your project is what opens the next course. One step forward in Closures.",
    );
  });

  it("still blocks on a project-only course once its brief exists", () => {
    const projectOnly = project({ hasTopic: false, modulesMastered: true, state: "brief-ready" });
    expect(pickProject([projectOnly])).toMatchObject({ slot: "early", review: false });
  });

  it("leaves every plan without projects exactly as before", () => {
    const base = input({ ...busy, startableCourses: [course()] });
    expect(planToday({ ...base, projects: [] })).toEqual(planToday(base));
  });

  it("writes no dashes", () => {
    const states = ["no-brief", "brief-ready", "brief-failed", "review-failed", "not-yet", "met"] as const;
    const text = JSON.stringify(
      states.flatMap((state) => [
        planToday(input({ projects: [project({ state, unviewedReview: state === "met" })] })),
        planToday(input({ projects: [project({ state, kind: "capstone", modulesMastered: true })] })),
      ]),
    );
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("planToday: a companion's final project", () => {
  const final = (over: Partial<TodayProject> = {}): TodayProject => ({
    courseId: "s4",
    programId: "cp1",
    programTitle: "AI Agents",
    courseTitle: "Shipping agents",
    kind: "capstone",
    state: "brief-ready",
    title: "Research assistant",
    requiredMet: 0,
    requiredTotal: 5,
    unviewedReview: false,
    modulesMastered: false,
    hasTopic: true,
    lastActiveAt: hoursAgo(3),
    href: "/programs/cp1/courses/s4/project",
    companionFinal: true,
    ...over,
  });
  const watching: PlanCompanion = {
    programId: "cp1",
    programTitle: "AI Agents",
    nextLesson: {
      id: "l9",
      title: "Evals",
      url: "https://lessons.invalid/agents/evals/",
      minutes: 9,
      sectionPosition: 4,
    },
    lastActiveAt: hoursAgo(1),
  };

  it("is a final project step named for the program, labelled Final project", () => {
    const plan = planToday(input({ projects: [final()] }));
    expect(plan.steps).toEqual([
      {
        kind: "project",
        kindLabel: "Final project",
        title: "Work on your final project: Research assistant",
        detail: "AI Agents. Your brief is ready.",
        minutes: 30,
        href: "/programs/cp1/courses/s4/project",
        actionLabel: "Open project",
      },
    ]);
    expect(plan.subline).toBe("Your final project is ready to work on.");
  });

  it("is offered before a brief exists, named for the program", () => {
    const [step] = planToday(input({ projects: [final({ state: "no-brief", title: null })] })).steps;
    expect(step).toMatchObject({
      title: "Work on your final project: AI Agents",
      detail: "AI Agents. Get the project brief to start.",
    });
  });

  it("never ranks as blocking, even if it looks mastered", () => {
    const mastered = final({ modulesMastered: true, state: "not-yet", requiredMet: 2 });
    expect(pickProject([mastered])).toMatchObject({ slot: "late", review: false });
    const plan = planToday(input({ topics: [topic()], projects: [mastered] }));
    expect(kinds(plan.steps)).toEqual(["continue", "project"]);
    expect(plan.steps[1]?.detail).not.toMatch(/mastered|opens|completes/);
  });

  it("yields to an ordinary blocking project", () => {
    const blocking: TodayProject = {
      ...final(),
      courseId: "c1",
      programId: "p1",
      programTitle: "TypeScript",
      courseTitle: "Unions",
      kind: "course",
      title: "Shape sorter",
      modulesMastered: true,
      lastActiveAt: hoursAgo(9),
      href: "/programs/p1/courses/c1/project",
      companionFinal: false,
    };
    expect(pickProject([final(), blocking])).toMatchObject({
      project: { courseId: "c1" },
      slot: "early",
    });
  });

  it("stays inside the three-step cap and leaves the watch step outside it", () => {
    const plan = planToday(
      input({
        review: review({ dueCount: 2, estimatedMinutes: 3 }),
        topics: [topic()],
        needsWork: [needsWork("Hoisting")],
        projects: [final()],
        companions: [watching],
      }),
    );
    expect(kinds(plan.steps)).toEqual(["review", "continue", "refresher", "watch-lesson"]);
    const roomy = planToday(input({ topics: [topic()], projects: [final()], companions: [watching] }));
    expect(kinds(roomy.steps)).toEqual(["continue", "project", "watch-lesson"]);
    expect(roomy.subline).toMatch(/Then work on your final project\. Then watch the next lesson\.$/);
  });

  it("offers its unopened review with the program name", () => {
    const [step] = planToday(
      input({ projects: [final({ state: "met", unviewedReview: true, requiredMet: 5 })] }),
    ).steps;
    expect(step).toMatchObject({
      kindLabel: "Final project",
      title: "Your project review is ready: Research assistant",
      detail: "AI Agents. Met: all required stories.",
    });
  });

  it("is not offered once Met and opened", () => {
    expect(planToday(input({ projects: [final({ state: "met" })] })).steps).toEqual([
      expect.objectContaining({ kind: "add-topic" }),
    ]);
  });

  it("writes no dashes", () => {
    const states = ["no-brief", "brief-ready", "brief-failed", "review-failed", "not-yet", "met"] as const;
    const text = JSON.stringify(
      states.map((state) =>
        planToday(input({ projects: [final({ state, unviewedReview: state === "met" })] })),
      ),
    );
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("dayLabel", () => {
  it("names the weekday and part of day in the learner's zone", () => {
    expect(dayLabel(new Date("2025-12-13T19:30:00Z"), "UTC")).toBe("Saturday evening");
    expect(dayLabel(new Date("2025-12-13T09:00:00Z"), "UTC")).toBe("Saturday morning");
    expect(dayLabel(new Date("2025-12-13T13:00:00Z"), "UTC")).toBe("Saturday afternoon");
    expect(dayLabel(new Date("2025-12-13T23:30:00Z"), "Asia/Tokyo")).toBe("Sunday morning");
  });
});
