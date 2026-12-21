import { describe, expect, it } from "vitest";
import {
  checkConceptMap,
  checkLearningPath,
  checkQuiz,
  checkLessons,
  MULTI_SELECT_OPTIONS,
  checkStudyGuide,
  checkAssessmentCoverage,
  describeValidIds,
  findPrerequisiteCycle,
  type Quiz,
} from "../src/index.js";
import * as f from "./fixtures";

const slugs = ["lexical-scope", "closures", "memory-leaks"];
const edge = (
  from: string,
  to: string,
  kind: "prerequisite" | "related" | "contrasts" = "prerequisite",
) => ({ from, to, kind });

describe("findPrerequisiteCycle", () => {
  it("returns null for an acyclic graph", () => {
    expect(findPrerequisiteCycle([edge("a", "b"), edge("b", "c"), edge("a", "c")])).toBeNull();
    expect(findPrerequisiteCycle([])).toBeNull();
  });

  it("detects a self-loop", () => {
    expect(findPrerequisiteCycle([edge("a", "a")])).toEqual(["a", "a"]);
  });

  it("returns the 3-cycle path, closed", () => {
    expect(
      findPrerequisiteCycle([edge("x", "a"), edge("a", "b"), edge("b", "c"), edge("c", "a")]),
    ).toEqual(["a", "b", "c", "a"]);
  });

  it("ignores non-prerequisite edges", () => {
    expect(
      findPrerequisiteCycle([edge("a", "b", "related"), edge("b", "a", "contrasts")]),
    ).toBeNull();
  });
});

describe("describeValidIds", () => {
  it("collapses contiguous numeric ids to a range", () => {
    expect(describeValidIds(["c1", "c2", "c3"])).toBe("c1..c3");
    expect(describeValidIds(new Set(["c3", "c1", "c2"]))).toBe("c1..c3");
  });
  it("lists non-contiguous ids", () => {
    expect(describeValidIds(["c1", "c3"])).toBe("c1, c3");
  });
});

describe("checkConceptMap", () => {
  it("passes a valid map", () => {
    expect(checkConceptMap(f.conceptMap(), f.allowedChunks)).toEqual([]);
  });

  it("flags an unknown chunk with the valid range", () => {
    const map = f.conceptMap();
    map.concepts[1]!.anchors = [{ chunk_id: "c99", label: "x" }];
    expect(checkConceptMap(map, f.allowedChunks)).toEqual([
      "concept 'closures' cites unknown chunk c99; valid ids are c1..c14",
    ]);
  });

  it("flags unknown chunk in a misconception anchor", () => {
    const map = f.conceptMap();
    map.concepts[0]!.misconceptions[0]!.anchor = { chunk_id: "c50", label: "x" };
    expect(checkConceptMap(map, f.allowedChunks)[0]).toContain(
      "misconception 1 of concept 'lexical-scope' cites unknown chunk c50",
    );
  });

  it("flags duplicate slugs, dangling edges and self edges", () => {
    const map = f.conceptMap();
    map.concepts[2]!.slug = "closures";
    map.edges.push(edge("closures", "ghost", "related"), edge("closures", "closures", "related"));
    const errors = checkConceptMap(map, f.allowedChunks);
    expect(errors).toContain("duplicate concept slug 'closures'");
    expect(errors.some((e) => e.includes("unknown concept 'ghost'"))).toBe(true);
    expect(errors.some((e) => e.includes("links a concept to itself"))).toBe(true);
  });

  it("reports the prerequisite cycle path", () => {
    const map = f.conceptMap();
    map.edges.push(edge("memory-leaks", "lexical-scope"));
    const errors = checkConceptMap(map, f.allowedChunks);
    expect(
      errors.some((e) =>
        e.includes("cycle: lexical-scope -> closures -> memory-leaks -> lexical-scope"),
      ),
    ).toBe(true);
  });

  it("optionally enforces the depth range", () => {
    expect(checkConceptMap(f.conceptMap(), f.allowedChunks, { enforceDepthRange: true })).toEqual([
      "depth 'skim' needs 5 to 10 concepts but got 3",
    ]);
  });
});

describe("checkLearningPath", () => {
  const edges = f.conceptMap().edges;

  it("passes a valid path", () => {
    expect(checkLearningPath(f.learningPath(), slugs, edges)).toEqual([]);
  });

  it("flags a concept missing from every module", () => {
    const path = f.learningPath();
    path.modules[1]!.concepts = ["closures"];
    expect(checkLearningPath(path, slugs)).toEqual([
      "concepts not placed in any module: memory-leaks",
    ]);
  });

  it("flags a concept in two modules", () => {
    const path = f.learningPath();
    path.modules[1]!.concepts.push("lexical-scope");
    expect(checkLearningPath(path, slugs)[0]).toContain(
      "'lexical-scope' appears in module 1 and module 2",
    );
  });

  it("flags unknown concepts and bad positions", () => {
    const path = f.learningPath();
    path.modules[1]!.position = 5;
    path.modules[1]!.concepts.push("ghost");
    const errors = checkLearningPath(path, slugs);
    expect(errors.some((e) => e.includes("position 5"))).toBe(true);
    expect(errors.some((e) => e.includes("unknown concept 'ghost'"))).toBe(true);
  });

  it("flags a module placed before its prerequisite", () => {
    const path = f.learningPath();
    path.modules = [
      { position: 1, title: "Closures", goal: "g", concepts: ["closures", "memory-leaks"] },
      { position: 2, title: "Scope", goal: "g", concepts: ["lexical-scope"] },
    ];
    expect(checkLearningPath(path, slugs, edges)).toEqual([
      "concept 'closures' (module 1) comes before its prerequisite 'lexical-scope' (module 2)",
    ]);
  });
});

describe("checkQuiz", () => {
  it("passes a valid quiz", () => {
    expect(checkQuiz(f.quiz(), slugs, f.allowedChunks)).toEqual([]);
  });

  it("flags unknown chunk and unknown concept", () => {
    const quiz = f.quiz();
    quiz.items[0]!.anchors = [{ chunk_id: "c99", label: "x" }];
    quiz.items[0]!.concepts = ["ghost"];
    const errors = checkQuiz(quiz, slugs, f.allowedChunks);
    expect(errors).toContain("quiz item 'q1' references unknown concept 'ghost'");
    expect(errors).toContain("quiz item 'q1' cites unknown chunk c99; valid ids are c1..c14");
  });

  it("flags a multiple choice item with zero correct options", () => {
    const quiz = f.quiz();
    quiz.items[1]!.options = [
      { text: "a", correct: false },
      { text: "b", correct: false },
    ];
    expect(checkQuiz(quiz, slugs, f.allowedChunks)[0]).toContain(
      "exactly one correct option but has 0",
    );
  });

  it("flags a multiple choice item with two correct options", () => {
    const quiz = f.quiz();
    quiz.items[1]!.options = [
      { text: "a", correct: true },
      { text: "b", correct: true },
    ];
    expect(checkQuiz(quiz, slugs, f.allowedChunks)[0]).toContain(
      "exactly one correct option but has 2",
    );
  });

  it("flags a multiple choice item without options and duplicate ids", () => {
    const quiz = f.quiz();
    delete quiz.items[1]!.options;
    quiz.items[1]!.id = "q1";
    const errors = checkQuiz(quiz, slugs, f.allowedChunks);
    expect(errors).toContain("duplicate quiz item id 'q1'");
    expect(errors.some((e) => e.includes("needs at least 2 options but has 0"))).toBe(true);
  });
});

const moduleSlugs = ["closures", "memory-leaks"];

describe("checkStudyGuide", () => {
  it("passes a valid guide, including a beyond_source term with no anchors", () => {
    expect(checkStudyGuide(f.studyGuide(), moduleSlugs, f.allowedChunks)).toEqual([]);
  });

  it("flags a missing module concept and a foreign concept", () => {
    const g = f.studyGuide();
    g.concepts[1]!.slug = "lexical-scope";
    const errors = checkStudyGuide(g, moduleSlugs, f.allowedChunks);
    expect(errors).toContain("study guide is missing module concepts: memory-leaks");
    expect(errors.some((e) => e.includes("'lexical-scope' is not in this module"))).toBe(true);
  });

  it("flags duplicate concepts and empty statements", () => {
    const g = f.studyGuide();
    g.concepts[1] = { slug: "closures", can_explain: [], can_do: [] };
    const errors = checkStudyGuide(g, moduleSlugs, f.allowedChunks);
    expect(errors.some((e) => e.includes("'closures' more than once"))).toBe(true);
    expect(errors.some((e) => e.includes("needs at least one can_explain or can_do"))).toBe(true);
  });

  it("flags a term for a foreign concept and unknown chunk ids", () => {
    const g = f.studyGuide();
    g.key_terms[0]!.concept = "lexical-scope";
    g.key_terms[0]!.anchors = [{ chunk_id: "c99", label: "x" }];
    g.read[0]!.anchor = { chunk_id: "c77", label: "x" };
    const errors = checkStudyGuide(g, moduleSlugs, f.allowedChunks);
    expect(
      errors.some((e) => e.includes("key term 'closure' references concept 'lexical-scope'")),
    ).toBe(true);
    expect(errors).toContain("key term 'closure' cites unknown chunk c99; valid ids are c1..c14");
    expect(errors.some((e) => e.includes("cites unknown chunk c77"))).toBe(true);
  });

  it("flags a term with no citation that is not beyond_source", () => {
    const g = f.studyGuide();
    g.key_terms[1]!.beyond_source = false;
    expect(checkStudyGuide(g, moduleSlugs, f.allowedChunks)).toEqual([
      "key term 'garbage collection' has no citation; cite the chunk that defines it or set beyond_source to true",
    ]);
  });
});

describe("checkAssessmentCoverage", () => {
  it("passes a covering quiz at 5/7 written (71%) and 1/7 multiple choice (14%)", () => {
    expect(checkAssessmentCoverage(f.assessmentQuiz(), moduleSlugs)).toEqual([]);
  });

  it("flags an uncovered concept", () => {
    const quiz = f.assessmentQuiz();
    quiz.items = quiz.items.filter((i) => !i.concepts.includes("memory-leaks"));
    expect(
      checkAssessmentCoverage(quiz, moduleSlugs).some(
        (e) => e === "no quiz item covers these module concepts: memory-leaks",
      ),
    ).toBe(true);
  });

  it("flags a foreign concept", () => {
    const quiz = f.assessmentQuiz();
    quiz.items[0]!.concepts = ["lexical-scope"];
    expect(
      checkAssessmentCoverage(quiz, moduleSlugs).some((e) =>
        e.includes("'lexical-scope' which is not in this module"),
      ),
    ).toBe(true);
  });

  it("flags too few written items", () => {
    const quiz = f.assessmentQuiz();
    quiz.items[1]!.kind = "predict";
    quiz.items[3]!.kind = "apply";
    expect(checkAssessmentCoverage(quiz, moduleSlugs)).toEqual([
      "only 3 of 7 items are short_answer, explain_why or code_challenge; at least 70% must be written",
    ]);
  });

  it("flags too many multiple choice items", () => {
    const quiz = f.assessmentQuiz();
    quiz.items[0]!.kind = "multiple_choice";
    quiz.items[1]!.kind = "multiple_choice";
    const errors = checkAssessmentCoverage(quiz, moduleSlugs);
    expect(errors).toContain("3 of 7 items are multiple_choice; at most 20% may be");
  });

  it("accepts exactly 70% written and exactly 20% multiple choice", () => {
    const quiz = f.assessmentQuiz();
    const template = quiz.items[0]!;
    const kinds = [
      ...Array(7).fill("short_answer"),
      ...Array(2).fill("multiple_choice"),
      "predict",
    ] as const;
    quiz.items = kinds.map((kind, i) => ({
      ...template,
      id: `x${i}`,
      kind,
      concepts: i % 2 === 0 ? ["closures"] : ["memory-leaks"],
    }));
    expect(checkAssessmentCoverage(quiz, moduleSlugs)).toEqual([]);
  });
});

describe("checkQuiz: beyond_source items without anchors", () => {
  it("allows no anchors only on a beyond_source item", () => {
    const quiz = f.quiz();
    quiz.items[0]!.anchors = [];
    expect(checkQuiz(quiz, slugs, f.allowedChunks)).toEqual([
      "quiz item 'q1' has no citation; cite the chunk it is based on, or set beyond_source to true if it goes past the sources",
    ]);
    quiz.items[0]!.beyond_source = true;
    expect(checkQuiz(quiz, slugs, f.allowedChunks)).toEqual([]);
  });

  it("still rejects an unknown chunk on a beyond_source item", () => {
    const quiz = f.quiz();
    quiz.items[0]!.beyond_source = true;
    quiz.items[0]!.anchors = [{ chunk_id: "c99", label: "x" }];
    expect(checkQuiz(quiz, slugs, f.allowedChunks)).toEqual([
      "quiz item 'q1' cites unknown chunk c99; valid ids are c1..c14",
    ]);
  });
});

describe("checkQuiz: multi_select", () => {
  const check = (item: ReturnType<typeof f.multiSelectItem>) =>
    checkQuiz({ module: 1, items: [item] }, slugs, f.allowedChunks);

  it("exports the option rules", () => {
    expect(MULTI_SELECT_OPTIONS).toEqual({ min: 4, max: 6, minCorrect: 2, minIncorrect: 1 });
  });

  it.each([4, 5, 6])("passes with %s options", (n) => {
    expect(check(f.multiSelectItem(n))).toEqual([]);
  });

  it("flags 3 and 7 options", () => {
    expect(check(f.multiSelectItem(3))).toEqual([
      "quiz item 'ms1' is multi_select and needs 4 to 6 options but has 3",
    ]);
    expect(check(f.multiSelectItem(7))[0]).toContain("needs 4 to 6 options but has 7");
  });

  it("flags a missing options list", () => {
    const item = f.multiSelectItem();
    delete item.options;
    expect(check(item)[0]).toContain("needs 4 to 6 options but has 0");
  });

  it("requires at least 2 correct options (1 is a multiple_choice question)", () => {
    const item = f.multiSelectItem(4);
    item.options!.forEach((o, i) => (o.correct = i === 0));
    expect(check(item)[0]).toContain("needs at least 2 correct options but has 1");
    item.options!.forEach((o, i) => (o.correct = i < 2));
    expect(check(item)).toEqual([]);
  });

  it("requires at least 1 incorrect option", () => {
    const item = f.multiSelectItem(4);
    item.options!.forEach((o) => (o.correct = true));
    expect(check(item)).toEqual([
      "quiz item 'ms1' is multi_select and needs at least 1 incorrect option but all 4 are correct",
    ]);
    item.options![3]!.correct = false;
    expect(check(item)).toEqual([]);
  });

  it("reports zero correct options once", () => {
    const item = f.multiSelectItem(4);
    item.options!.forEach((o) => (o.correct = false));
    expect(check(item)).toEqual([
      "quiz item 'ms1' is multi_select and needs at least 2 correct options but has 0; use multiple_choice for a single right answer",
    ]);
  });
});

describe("checkAssessmentCoverage: multi_select is recall, not written", () => {
  const mixed = (written: number, ms: number, mc = 0): Quiz => {
    const template = f.assessmentQuiz().items[0]!;
    const kinds = [
      ...Array(written).fill("short_answer"),
      ...Array(ms).fill("multi_select"),
      ...Array(mc).fill("multiple_choice"),
    ];
    while (kinds.length < 10) kinds.push("apply");
    return {
      module: 1,
      items: kinds.map((kind, i) => ({
        ...template,
        id: `m${i}`,
        kind,
        concepts: [i % 2 === 0 ? "closures" : "memory-leaks"],
      })),
    };
  };
  const moduleSlugs = ["closures", "memory-leaks"];

  it("accepts 3 multi_select of 10 (exactly 30% recall) with 7 written", () => {
    expect(checkAssessmentCoverage(mixed(7, 3), moduleSlugs)).toEqual([]);
  });

  it("flags a 4th recall item and counts multi_select with multiple_choice", () => {
    expect(checkAssessmentCoverage(mixed(7, 2, 1), moduleSlugs)).toEqual([]);
    expect(checkAssessmentCoverage(mixed(6, 3, 1), moduleSlugs)).toContain(
      "4 of 10 items are multiple_choice, multi_select or predict_output; at most 30% may be",
    );
  });

  it("does not count multi_select as written", () => {
    expect(checkAssessmentCoverage(mixed(6, 3), moduleSlugs)).toContain(
      "only 6 of 10 items are short_answer, explain_why or code_challenge; at least 70% must be written",
    );
  });
});

describe("checkLessons", () => {
  const moduleSlugs = ["lexical-scope", "closures", "memory-leaks"];
  const check = (set = f.lessons(), allowed: string[] = f.allowedChunks) =>
    checkLessons(set, moduleSlugs, allowed);

  it("passes a valid set, including a beyond_source section with no anchors", () => {
    expect(check()).toEqual([]);
  });

  it("flags a module concept no lesson teaches", () => {
    const set = f.lessons();
    set.lessons[1]!.concept_slugs = ["closures"];
    expect(check(set)).toEqual(["no lesson teaches these module concepts: memory-leaks"]);
  });

  it("flags a concept from outside the module", () => {
    const set = f.lessons();
    set.lessons[0]!.concept_slugs.push("ghost");
    expect(check(set)[0]).toBe(
      "lesson 1 ('What a closure is') lists concept 'ghost' which is not in this module; valid slugs are lexical-scope, closures, memory-leaks",
    );
  });

  it("flags an unknown chunk id", () => {
    const set = f.lessons();
    set.lessons[0]!.sections[0]!.anchors = ["c99"];
    expect(check(set)).toEqual([
      "section 'Scope first' of lesson 1 ('What a closure is') cites unknown chunk c99; valid ids are c1..c14",
    ]);
  });

  it("flags a non-beyond-source section with no anchors, but not a beyond-source one", () => {
    const set = f.lessons();
    set.lessons[0]!.sections[0]!.anchors = [];
    expect(check(set)).toEqual([
      "section 'Scope first' of lesson 1 ('What a closure is') has no citation; cite the chunk it is based on, or set beyond_source to true if it is written from general knowledge",
    ]);
    set.lessons[0]!.sections[0]!.beyond_source = true;
    expect(check(set)).toEqual([]);
  });

  it("still validates anchors on a beyond_source section", () => {
    const set = f.lessons();
    set.lessons[1]!.sections[0]!.anchors = ["c50"];
    expect(check(set)[0]).toContain("cites unknown chunk c50");
  });

  it("flags duplicate titles ignoring case and surrounding space", () => {
    const set = f.lessons();
    set.lessons[1]!.title = "  what a CLOSURE is ";
    expect(check(set)).toEqual([
      "lesson 2 ('  what a CLOSURE is ') repeats an earlier lesson title; titles must be unique",
    ]);
  });

  it("accepts a plain array or a Set of allowed ids", () => {
    expect(check(f.lessons(), ["c1", "c3"])).toEqual([]);
    expect(checkLessons(f.lessons(), new Set(moduleSlugs), new Set(["c1", "c3"]))).toEqual([]);
  });
});
