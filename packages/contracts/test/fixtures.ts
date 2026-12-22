import type {
  CapturePayload,
  Chunk,
  ConceptMap,
  CourseRedraft,
  DraftCourse,
  GradingResult,
  LearningPath,
  Lessons,
  ProgramDraft,
  ProgramReplan,
  ProgramResearch,
  ProjectBrief,
  ProjectReview,
  Project,
  Quiz,
  StudyGuide,
} from "../src/index.js";

export const anchor = (n: number) => ({ chunk_id: `c${n}`, label: `#section-${n}` });

export const conceptMap = (): ConceptMap => ({
  topic: "JavaScript closures",
  depth: "skim",
  concepts: [
    {
      slug: "lexical-scope",
      name: "Lexical scope",
      summary: "A function sees the variables of the place it was written.",
      difficulty: 2,
      anchors: [anchor(1)],
      misconceptions: [
        {
          statement: "Scope depends on where a function is called.",
          correction: "It depends on where it is defined.",
          anchor: anchor(2),
        },
      ],
    },
    {
      slug: "closures",
      name: "Closures",
      summary: "A function bundled with the variables it captured.",
      difficulty: 3,
      anchors: [anchor(2), anchor(3)],
      misconceptions: [],
      beyond_source: false,
    },
    {
      slug: "memory-leaks",
      name: "Closure memory leaks",
      summary: "Captured variables stay alive as long as the closure does.",
      difficulty: 4,
      anchors: [anchor(3)],
      misconceptions: [],
      beyond_source: true,
    },
  ],
  edges: [
    { from: "lexical-scope", to: "closures", kind: "prerequisite" },
    { from: "closures", to: "memory-leaks", kind: "prerequisite" },
  ],
});

export const learningPath = (): LearningPath => ({
  topic: "JavaScript closures",
  modules: [
    {
      position: 1,
      title: "Scope",
      goal: "Predict which variables a function can see.",
      concepts: ["lexical-scope"],
    },
    {
      position: 2,
      title: "Closures",
      goal: "Write a function that remembers state.",
      concepts: ["closures", "memory-leaks"],
    },
  ],
});

export const quiz = (): Quiz => ({
  module: 1,
  items: [
    {
      id: "q1",
      kind: "short_answer",
      prompt: "What is lexical scope?",
      concepts: ["lexical-scope"],
      anchors: [anchor(1)],
      answer: "Variable lookup follows where the function is written.",
      rubric: {
        full: "Mentions definition site.",
        partial: "Mentions scope only.",
        wrong: "Says call site.",
      },
      difficulty: 2,
    },
    {
      id: "q2",
      kind: "multiple_choice",
      prompt: "Where does a function look up free variables?",
      concepts: ["lexical-scope"],
      anchors: [anchor(1)],
      options: [
        { text: "Where it was defined", correct: true },
        {
          text: "Where it is called",
          correct: false,
          misconception: "Scope depends on the call site.",
        },
      ],
      answer: "Where it was defined",
      rubric: { full: "Defined.", partial: "n/a", wrong: "Called." },
      beyond_source: false,
    },
  ],
});

export const project = (): Project => ({
  size: "drill",
  title: "Counter factory",
  brief: "Build a counter using a closure.",
  concepts: ["closures"],
  requirements: ["Each counter keeps private state"],
  stretch: [],
  proves: "You can use closures to hold private state.",
  anchors: [anchor(2)],
  beyond_source: false,
});

export const chunk = (): Chunk => ({
  id: "6f1d1c5e-0000-4000-8000-000000000001",
  source_id: "6f1d1c5e-0000-4000-8000-000000000002",
  position: 0,
  anchor: { kind: "heading", label: "#installation", value: "installation" },
  text: "Install the package.",
  token_count: 6,
});

export const capture = (): CapturePayload => ({
  new_topic: { title: "Closures", depth: "learn" },
  url: "https://example.com/post",
  title: "A post",
  mode: "article",
  html: "<article><p>Hello</p></article>",
  text: "Hello",
  captured_at: "2026-12-19T10:00:00.000Z",
});

export const gradingResult = (): GradingResult => ({
  score: 0.5,
  feedback: "You named scope but not the definition site.",
  concepts_shown: ["lexical-scope"],
  concepts_missed: ["closures"],
  reread: { chunk_id: "c1", label: "#scope" },
});

export const allowedChunks = Array.from({ length: 14 }, (_, i) => `c${i + 1}`);

export const studyGuide = (): StudyGuide => ({
  overview: "Closures let a function keep the variables it was defined with.",
  concepts: [
    {
      slug: "closures",
      can_explain: ["Explain why a closure keeps access to outer variables."],
      can_do: ["Write a function that returns a counter."],
    },
    {
      slug: "memory-leaks",
      can_explain: ["Explain how a closure can keep memory alive."],
      can_do: [],
    },
  ],
  key_terms: [
    {
      term: "closure",
      definition: "A function bundled with its lexical environment.",
      concept: "closures",
      anchors: [anchor(2)],
    },
    {
      term: "garbage collection",
      definition: "Automatic reclaiming of unreachable memory.",
      concept: "memory-leaks",
      anchors: [],
      beyond_source: true,
    },
  ],
  expect: [{ kind: "explain_why", description: "Explain why a closure sees a variable." }],
  read: [{ anchor: anchor(2), why: "Defines closures with an example." }],
});

/** Assessment for the closures module: 7 items, 5 written, 1 multiple choice, 1 predict. */
export const assessmentQuiz = (): Quiz => {
  const base = (id: string, kind: Quiz["items"][number]["kind"], concepts: string[]) => ({
    id,
    kind,
    prompt: `Question ${id}`,
    concepts,
    anchors: [anchor(2)],
    answer: "a",
    rubric: { full: "f", partial: "p", wrong: "w" },
  });
  return {
    module: 2,
    items: [
      base("a1", "short_answer", ["closures"]),
      base("a2", "explain_why", ["closures"]),
      base("a3", "short_answer", ["memory-leaks"]),
      base("a4", "explain_why", ["memory-leaks"]),
      base("a5", "short_answer", ["closures", "memory-leaks"]),
      base("a6", "predict", ["closures"]),
      {
        ...base("a7", "multiple_choice", ["memory-leaks"]),
        options: [
          { text: "x", correct: true },
          { text: "y", correct: false },
        ],
      },
    ],
  };
};

const counterCases = (language: "javascript" | "typescript" | "python") => ({
  examples: [
    {
      name: "counts up",
      args: [],
      calls: [[], [], []],
      expected: [1, 2, 3],
      explain: "Each call adds one.",
    },
  ],
  tests: [
    { name: "independent counters", args: [], calls: [[], []], expected: [1, 2] },
    { name: "single call", args: [], calls: [[]], expected: [1] },
    { name: "custom start", args: [10], calls: [[], []], expected: [11, 12] },
  ],
  language,
});

const SOLUTIONS = {
  javascript: {
    starter: "function makeCounter(start = 0) {\n  // your code\n}",
    solution: "function makeCounter(start = 0) {\n  let n = start;\n  return () => ++n;\n}",
  },
  typescript: {
    starter: "function makeCounter(start: number = 0): () => number {\n  // your code\n}",
    solution:
      "function makeCounter(start: number = 0): () => number {\n  let n = start;\n  return () => ++n;\n}",
  },
  python: {
    starter: "def makeCounter(start=0):\n    # your code\n    pass",
    solution:
      "def makeCounter(start=0):\n    n = start\n    def counter():\n        nonlocal n\n        n += 1\n        return n\n    return counter",
  },
} as const;

/** A valid function-mode code_challenge quiz item in the given language. */
export const codeItem = (
  language: "javascript" | "typescript" | "python" = "javascript",
  id = "k1",
): Quiz["items"][number] => {
  const { examples, tests } = counterCases(language);
  return {
    id,
    kind: "code_challenge",
    prompt: "Write `makeCounter(start)` that returns a function counting up from `start`.",
    concepts: ["closures"],
    anchors: [anchor(2)],
    answer: "The inner function keeps a reference to n, so the count survives between calls.",
    rubric: {
      full: "Explains that the inner function closes over n.",
      partial: "Says it remembers the count without naming the captured variable.",
      wrong: "Says the count is recomputed or stored globally.",
    },
    code: {
      language,
      task: "write",
      mode: "function",
      entry: "makeCounter",
      ...SOLUTIONS[language],
      examples,
      tests,
    },
  };
};

/** A valid stdout-mode code_challenge item. */
export const stdoutItem = (id = "k2"): Quiz["items"][number] => ({
  ...codeItem("javascript", id),
  prompt: "Print the numbers 1 to 3, one per line.",
  code: {
    language: "javascript",
    task: "fix",
    mode: "stdout",
    entry: "",
    starter: "for (let i = 0; i < 3; i++) {\n  console.log(i);\n}",
    solution: "for (let i = 1; i <= 3; i++) {\n  console.log(i);\n}",
    examples: [{ name: "one to three", args: [], expected: ["1", "2", "3"] }],
    tests: [{ name: "full output", args: [], expected: ["1", "2", "3"] }],
  },
});

/** Assessment for a code topic: 4 written (2 code) plus predict, mc... mix tuned in tests. */
export const codeAssessmentQuiz = (): Quiz => {
  const quiz = assessmentQuiz();
  quiz.items[0] = { ...codeItem("javascript", "a1"), concepts: ["closures"] };
  quiz.items[2] = { ...codeItem("javascript", "a3"), concepts: ["memory-leaks"] };
  return quiz;
};

/** A valid predict_output item. */
export const predictItem = (
  language: "javascript" | "typescript" | "python" = "javascript",
  id = "p1",
): Quiz["items"][number] => ({
  id,
  kind: "predict_output",
  prompt: "What does this program print?",
  concepts: ["closures"],
  anchors: [anchor(2)],
  answer: "Each call to the counter shares one captured variable, so it prints 1, 2, 3.",
  rubric: { full: "Prints 1, 2, 3.", partial: "n/a", wrong: "Prints 1 three times." },
  predict:
    language === "python"
      ? {
          language,
          program:
            "def make():\n    n = 0\n    def inc():\n        nonlocal n\n        n += 1\n        return n\n    return inc\n\nc = make()\nprint(c())\nprint(c())\nprint(c())",
          expected_output: ["1", "2", "3"],
        }
      : {
          language,
          program:
            "function make() {\n  let n = 0;\n  return () => ++n;\n}\nconst c = make();\nconsole.log(c());\nconsole.log(c());\nconsole.log(c());",
          expected_output: ["1", "2", "3"],
        },
});

/** A valid multi_select item with `optionCount` options (first half correct, at least 2 correct and 1 incorrect). */
export const multiSelectItem = (optionCount = 5, id = "ms1"): Quiz["items"][number] => {
  const correctCount = Math.max(2, Math.floor(optionCount / 2));
  return {
    id,
    kind: "multi_select",
    prompt: "Which keywords declare a variable? Select all that apply.",
    concepts: ["closures"],
    anchors: [anchor(2)],
    options: Array.from({ length: optionCount }, (_, i) => ({
      text: `option ${i + 1}`,
      correct: i < correctCount,
      ...(i >= correctCount ? { misconception: `wrong ${i + 1}` } : {}),
    })),
    answer: "const, let and var declare variables.",
    rubric: { full: "all right", partial: "some right", wrong: "none right" },
  };
};

export const lessons = (): Lessons => ({
  lessons: [
    {
      title: "What a closure is",
      concept_slugs: ["lexical-scope", "closures"],
      objectives: ["Explain lexical scope", "Write a function that keeps state"],
      estimated_minutes: 8,
      sections: [
        {
          heading: "Scope first",
          body_markdown:
            "A function sees the variables where it was written.\n\n```js\nconst a = 1;\n```",
          anchors: ["c1"],
          beyond_source: false,
        },
      ],
      clear_on: ["Scope follows where code is written", "A closure keeps its variables alive"],
    },
    {
      title: "Closures and memory",
      concept_slugs: ["memory-leaks"],
      objectives: ["Explain how captured variables stay alive", "Spot a leak"],
      estimated_minutes: 6,
      sections: [
        {
          heading: "Garbage collection",
          body_markdown: "Memory is freed when nothing refers to it.",
          anchors: [],
          beyond_source: true,
        },
        {
          heading: "Captured variables",
          body_markdown: "A closure keeps the variables it uses reachable.",
          anchors: ["c3"],
          beyond_source: false,
        },
      ],
      clear_on: ["Reachable memory is kept", "Closures keep what they use reachable"],
    },
  ],
});

// ─── Program drafting ────────────────────────────────────────────────────────

export const draftCourse = (over: Partial<DraftCourse> = {}): DraftCourse => ({
  title: "Types basics",
  goal: "Read and write simple type annotations.",
  objectives: ["Explain what a type annotation does", "Write annotations for functions"],
  hours: 8,
  prerequisites: [],
  kind: "core",
  why_here: "Everything later relies on it.",
  library_source_ids: [],
  research_source_urls: [],
  ...over,
});

/** A valid working-depth draft: 5 courses, 40 hours, the capstone last. */
export const programDraft = (): ProgramDraft => ({
  title: "Working TypeScript",
  goal: {
    statement: "Build and ship a typed web service in TypeScript.",
    done_when: ["The service compiles with strict mode", "Its routes have tests"],
  },
  rationale: "Types first, then functions, then modules, then tooling, then a capstone.",
  courses: [
    draftCourse({ title: "Types basics" }),
    draftCourse({ title: "Functions and generics", prerequisites: [1] }),
    draftCourse({ title: "Modules and tooling", prerequisites: [1, 2] }),
    draftCourse({ title: "Testing typed code", prerequisites: [2, 3], hours: 8 }),
    draftCourse({
      title: "Capstone: typed service",
      kind: "capstone",
      prerequisites: [3, 4],
      objectives: ["Build a service with strict types", "Deploy it and measure its error rate"],
    }),
  ],
  reference_urls: ["https://example.org/ts-curriculum"],
});

export const draftContext = {
  depth: "working" as const,
  libraryIds: ["lib-1", "lib-2"],
  researchUrls: ["https://example.org/a", "https://example.org/b"],
  curriculumUrls: ["https://example.org/ts-curriculum"],
};

export const programResearch = (): ProgramResearch => ({
  summary: "Official docs and the standard curricula teach types, then functions, then tooling.",
  curricula: [
    {
      title: "TypeScript handbook",
      url: "https://example.org/ts-curriculum",
      why: "Official order.",
    },
    { title: "University syllabus", url: "https://example.org/syllabus", why: "Adds testing." },
  ],
  sources: [
    {
      url: "https://example.org/a",
      title: "Types explained",
      kind: "article",
      subjects: ["typescript"],
      covers: "Types and annotations.",
      level: "intro",
    },
  ],
});

export const courseRedraft = (): CourseRedraft => ({ course: draftCourse() });

export const programReplan = (): ProgramReplan => ({
  summary: "One extra course on generics.",
  changes: [
    {
      op: "insert",
      after_position: 1,
      reason: "Weak on generic constraints",
      course: draftCourse({ title: "Generics drill" }),
    },
  ],
});

export const WIREFRAME =
  '<svg viewBox="0 0 375 600" xmlns="http://www.w3.org/2000/svg"><rect x="10" y="10" width="355" height="60" fill="none" stroke="black"/><text x="20" y="45">Todo list</text></svg>';

const story = (n: number, required: boolean) => ({
  id: `s${n}`,
  text: `Add item number ${n} to the list`,
  required,
  checks: [`Item ${n} shows up after pressing Add`],
});

/** A valid course project brief: 3 required and 1 Bonus story, junior, 4 hours. */
export const projectBrief = (): ProjectBrief => ({
  title: "Typed todo API",
  pitch: "Build a tiny typed API for a todo list.",
  difficulty: "junior",
  skills: ["TypeScript", "Node"],
  estimated_hours: 4,
  brief_markdown:
    "Your challenge is to build a small todo API in TypeScript and keep it type safe.",
  user_stories: [story(1, true), story(2, true), story(3, true), story(4, false)],
  ideas_to_test_yourself: ["Add a due date field", "Return a 404 for an unknown id"],
  assets: {
    spec_markdown: "GET /todos returns a list. POST /todos adds one.",
    sample_data: [
      { filename: "todos.json", language: "json", content: '[{"id":1,"title":"Buy milk"}]' },
    ],
    starter_readme_markdown: "# Typed todo API\n\n- [ ] Add a todo\n\nRun npm test.",
    wireframe_svg: "",
    acceptance_tests: {
      kind: "commands",
      filename: "check.sh",
      language: "bash",
      content: "curl -s localhost:3000/todos",
      run: "bash check.sh",
    },
  },
});

export const reviewFiles = [
  { path: "src/app.ts", lineCount: 40 },
  { path: "README.md", lineCount: 10 },
];

/** A valid review of `projectBrief()` against `reviewFiles`. */
export const projectReview = (): ProjectReview => ({
  summary: "A clean start: the list works and the types are tight.",
  stories: ["s1", "s2", "s3", "s4"].map((id) => ({
    story_id: id,
    status: "met" as const,
    evidence: [{ path: "src/app.ts", line_start: 3, line_end: 12, note: "Handles the story" }],
    feedback: "Works as described.",
  })),
  strengths: ["Small, readable functions"],
  improvements: [
    {
      title: "Validate the body",
      why: "Bad input reaches the store.",
      path: "src/app.ts",
      line: 8,
      suggestion_markdown: "Check the title before saving.",
    },
  ],
  next_steps: ["Add a test for the 404 path"],
});
