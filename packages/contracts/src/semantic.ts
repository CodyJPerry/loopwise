// Layer 2 validation: rules JSON Schema cannot express. Every function returns a list of
// human-readable error strings (empty list = OK) written so they can be pasted into a retry prompt.
import type { CodeLanguage } from "./code-challenge";
import type {
  Anchor,
  ConceptEdge,
  ConceptMap,
  LearningPath,
  Lessons,
  Quiz,
  StudyGuide,
} from "./types";

type IdSet = ReadonlySet<string> | readonly string[];

const toSet = (ids: IdSet): ReadonlySet<string> => (ids instanceof Set ? ids : new Set(ids));

/** "c1..c14" when ids are one prefix with contiguous numbers, otherwise a (capped) list. */
export function describeValidIds(ids: IdSet): string {
  const list = [...toSet(ids)];
  if (list.length === 0) return "(none)";
  const parsed = list.map((id) => /^(.*?)(\d+)$/.exec(id));
  if (parsed.every((m) => m !== null)) {
    const prefix = parsed[0]![1]!;
    const nums = parsed.map((m) => (m![1] === prefix ? Number(m![2]) : NaN)).sort((a, b) => a - b);
    const contiguous = nums.every(
      (n, i) => !Number.isNaN(n) && (i === 0 || n === nums[i - 1]! + 1),
    );
    if (contiguous) {
      return nums.length === 1
        ? `${prefix}${nums[0]}`
        : `${prefix}${nums[0]}..${prefix}${nums.at(-1)}`;
    }
  }
  const shown = list.slice(0, 30).join(", ");
  return list.length > 30 ? `${shown}, ... (${list.length} total)` : shown;
}

function checkAnchors(
  owner: string,
  anchors: readonly Anchor[],
  allowed: ReadonlySet<string>,
): string[] {
  const errors: string[] = [];
  for (const anchor of anchors) {
    if (!allowed.has(anchor.chunk_id)) {
      errors.push(
        `${owner} cites unknown chunk ${anchor.chunk_id}; valid ids are ${describeValidIds(allowed)}`,
      );
    }
  }
  return errors;
}

/**
 * Finds a cycle among `prerequisite` edges. Returns the cycle as a closed path, e.g.
 * ["a", "b", "c", "a"] (a self-loop is ["a", "a"]), or null when the graph is acyclic.
 * Edge direction does not matter for detection; by convention `from` is the prerequisite of `to`.
 */
export function findPrerequisiteCycle(
  edges: readonly Pick<ConceptEdge, "from" | "to" | "kind">[],
): string[] | null {
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.kind !== "prerequisite") continue;
    next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
  }
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];

  const visit = (node: string): string[] | null => {
    state.set(node, "visiting");
    stack.push(node);
    for (const neighbor of next.get(node) ?? []) {
      if (state.get(neighbor) === "visiting") {
        return [...stack.slice(stack.indexOf(neighbor)), neighbor];
      }
      if (!state.has(neighbor)) {
        const cycle = visit(neighbor);
        if (cycle) return cycle;
      }
    }
    stack.pop();
    state.set(node, "done");
    return null;
  };

  for (const node of next.keys()) {
    if (!state.has(node)) {
      const cycle = visit(node);
      if (cycle) return cycle;
    }
  }
  return null;
}

export const DEPTH_CONCEPT_RANGE = {
  skim: { min: 5, max: 10 },
  learn: { min: 10, max: 25 },
  master: { min: 1, max: Infinity },
} as const;

export interface ConceptMapCheckOptions {
  /** Also require the concept count to fall in the range for the map's depth (docs/PRODUCT.md). */
  enforceDepthRange?: boolean;
}

/** Citations exist, slugs unique, edges resolve, prerequisites acyclic. */
export function checkConceptMap(
  map: ConceptMap,
  allowedChunkIds: IdSet,
  options: ConceptMapCheckOptions = {},
): string[] {
  const allowed = toSet(allowedChunkIds);
  const errors: string[] = [];
  const slugs = new Set<string>();

  for (const concept of map.concepts) {
    if (slugs.has(concept.slug)) errors.push(`duplicate concept slug '${concept.slug}'`);
    slugs.add(concept.slug);
    errors.push(...checkAnchors(`concept '${concept.slug}'`, concept.anchors, allowed));
    for (const [i, m] of (concept.misconceptions ?? []).entries()) {
      if (m.anchor) {
        errors.push(
          ...checkAnchors(
            `misconception ${i + 1} of concept '${concept.slug}'`,
            [m.anchor],
            allowed,
          ),
        );
      }
    }
  }

  for (const edge of map.edges) {
    for (const end of ["from", "to"] as const) {
      if (!slugs.has(edge[end])) {
        errors.push(
          `edge ${edge.from} -> ${edge.to} (${edge.kind}) references unknown concept '${edge[end]}' in '${end}'`,
        );
      }
    }
    if (edge.from === edge.to) {
      errors.push(`edge ${edge.from} -> ${edge.to} (${edge.kind}) links a concept to itself`);
    }
  }

  const cycle = findPrerequisiteCycle(map.edges);
  if (cycle && cycle.length > 2) {
    errors.push(
      `prerequisite edges form a cycle: ${cycle.join(" -> ")}; remove or reverse one edge`,
    );
  }

  if (options.enforceDepthRange) {
    const { min, max } = DEPTH_CONCEPT_RANGE[map.depth];
    const n = map.concepts.length;
    if (n < min || n > max) {
      errors.push(`depth '${map.depth}' needs ${min} to ${max} concepts but got ${n}`);
    }
  }
  return errors;
}

/**
 * Every referenced concept exists, each concept is in exactly one module, positions run 1..n,
 * and (when `edges` is given) no module precedes the module of one of its prerequisites.
 */
export function checkLearningPath(
  path: LearningPath,
  conceptSlugs: IdSet,
  edges: readonly ConceptEdge[] = [],
): string[] {
  const known = toSet(conceptSlugs);
  const errors: string[] = [];
  const moduleOf = new Map<string, number>();

  for (const [i, mod] of path.modules.entries()) {
    if (mod.position !== i + 1) {
      errors.push(
        `module at index ${i} has position ${mod.position}; positions must run 1..${path.modules.length} in order`,
      );
    }
    for (const slug of mod.concepts) {
      if (!known.has(slug)) {
        errors.push(`module ${mod.position} ('${mod.title}') references unknown concept '${slug}'`);
        continue;
      }
      const earlier = moduleOf.get(slug);
      if (earlier !== undefined) {
        errors.push(
          `concept '${slug}' appears in module ${earlier} and module ${mod.position}; each concept belongs to exactly one module`,
        );
      } else {
        moduleOf.set(slug, mod.position);
      }
    }
  }

  const missing = [...known].filter((slug) => !moduleOf.has(slug));
  if (missing.length > 0) {
    errors.push(`concepts not placed in any module: ${missing.join(", ")}`);
  }

  for (const edge of edges) {
    if (edge.kind !== "prerequisite") continue;
    const fromModule = moduleOf.get(edge.from);
    const toModule = moduleOf.get(edge.to);
    if (fromModule !== undefined && toModule !== undefined && fromModule > toModule) {
      errors.push(
        `concept '${edge.to}' (module ${toModule}) comes before its prerequisite '${edge.from}' (module ${fromModule})`,
      );
    }
  }
  return errors;
}

/** Option counts for `multi_select` (select all that apply) items. */
export const MULTI_SELECT_OPTIONS = { min: 4, max: 6, minCorrect: 2, minIncorrect: 1 } as const;

/** Concept slugs and citations resolve; ids unique; multiple choice has options with exactly one correct. */
export function checkQuiz(quiz: Quiz, conceptSlugs: IdSet, allowedChunkIds: IdSet): string[] {
  const slugs = toSet(conceptSlugs);
  const allowed = toSet(allowedChunkIds);
  const errors: string[] = [];
  const ids = new Set<string>();

  for (const item of quiz.items) {
    const label = `quiz item '${item.id}'`;
    if (ids.has(item.id)) errors.push(`duplicate quiz item id '${item.id}'`);
    ids.add(item.id);

    for (const slug of item.concepts) {
      if (!slugs.has(slug)) errors.push(`${label} references unknown concept '${slug}'`);
    }
    errors.push(...checkAnchors(label, item.anchors, allowed));
    if (item.anchors.length === 0 && !item.beyond_source) {
      errors.push(
        `${label} has no citation; cite the chunk it is based on, or set beyond_source to true if it goes past the sources`,
      );
    }

    if (item.kind === "multi_select") {
      const options = item.options ?? [];
      const correct = options.filter((o) => o.correct).length;
      const incorrect = options.length - correct;
      if (options.length < MULTI_SELECT_OPTIONS.min || options.length > MULTI_SELECT_OPTIONS.max) {
        errors.push(
          `${label} is multi_select and needs ${MULTI_SELECT_OPTIONS.min} to ${MULTI_SELECT_OPTIONS.max} options but has ${options.length}`,
        );
      } else {
        if (correct < MULTI_SELECT_OPTIONS.minCorrect) {
          errors.push(
            `${label} is multi_select and needs at least ${MULTI_SELECT_OPTIONS.minCorrect} correct options but has ${correct}; use multiple_choice for a single right answer`,
          );
        }
        if (incorrect < MULTI_SELECT_OPTIONS.minIncorrect) {
          errors.push(
            `${label} is multi_select and needs at least 1 incorrect option but all ${options.length} are correct`,
          );
        }
      }
    }

    if (item.kind === "multiple_choice") {
      const options = item.options ?? [];
      const correct = options.filter((o) => o.correct).length;
      if (options.length < 2) {
        errors.push(
          `${label} is multiple_choice and needs at least 2 options but has ${options.length}`,
        );
      } else if (correct !== 1) {
        errors.push(
          `${label} is multiple_choice and must have exactly one correct option but has ${correct}`,
        );
      }
    }
  }
  return errors;
}

/**
 * Learner-facing rules for the kind mix of a module assessment (docs/PROMPTS.md).
 * predict_output is NOT written: predicting a result is recall, not articulation. It appears on
 * code topics only.
 */
export const ASSESSMENT_MIX = {
  /** Minimum share of written items: short_answer, explain_why and code_challenge. */
  minWrittenShare: 0.7,
  /** Maximum share of multiple_choice items. */
  maxMultipleChoiceShare: 0.2,
  /** multiple_choice, multi_select and predict_output together (recall and recognition, not explanation). */
  maxRecallShare: 0.3,
  /** Code challenges: required on code topics (at least `minItems`, at most `maxShare`), never otherwise. */
  codeChallenge: { minItems: 1, maxShare: 0.4 },
} as const;

/**
 * Study guide for one module: every module concept is covered, nothing foreign, citations resolve,
 * and a key term without a citation must be flagged beyond_source.
 */
export function checkStudyGuide(
  guide: StudyGuide,
  moduleConceptSlugs: IdSet,
  allowedChunkIds: IdSet,
): string[] {
  const module = toSet(moduleConceptSlugs);
  const allowed = toSet(allowedChunkIds);
  const errors: string[] = [];
  const covered = new Set<string>();

  for (const entry of guide.concepts) {
    if (!module.has(entry.slug)) {
      errors.push(
        `study guide concept '${entry.slug}' is not in this module; valid slugs are ${[...module].join(", ")}`,
      );
      continue;
    }
    if (covered.has(entry.slug))
      errors.push(`study guide lists concept '${entry.slug}' more than once`);
    covered.add(entry.slug);
    if (entry.can_explain.length + entry.can_do.length === 0) {
      errors.push(
        `study guide concept '${entry.slug}' needs at least one can_explain or can_do statement`,
      );
    }
  }
  const missing = [...module].filter((slug) => !covered.has(slug));
  if (missing.length > 0) {
    errors.push(`study guide is missing module concepts: ${missing.join(", ")}`);
  }

  for (const term of guide.key_terms) {
    const label = `key term '${term.term}'`;
    if (!module.has(term.concept)) {
      errors.push(`${label} references concept '${term.concept}' which is not in this module`);
    }
    errors.push(...checkAnchors(label, term.anchors, allowed));
    if (term.anchors.length === 0 && !term.beyond_source) {
      errors.push(
        `${label} has no citation; cite the chunk that defines it or set beyond_source to true`,
      );
    }
  }

  for (const pointer of guide.read) {
    errors.push(...checkAnchors(`reading pointer '${pointer.why}'`, [pointer.anchor], allowed));
  }
  return errors;
}

export interface AssessmentCoverageOptions {
  /** The topic's code language. Null or undefined means a non-code topic: no code challenges allowed. */
  topicLanguage?: CodeLanguage | null;
}

/**
 * Assessment quiz for one module: every module concept is asked about at least once, no concept
 * from outside the module, at least 70% written kinds (short_answer, explain_why, code_challenge),
 * at most 20% multiple choice. On code topics at least 1 and at most 40% of items are code
 * challenges; on non-code topics there are none.
 * Combine with `checkQuiz` and `checkCodeChallenges` for citations and structure.
 */
export function checkAssessmentCoverage(
  quiz: Quiz,
  moduleConceptSlugs: IdSet,
  options: AssessmentCoverageOptions = {},
): string[] {
  const module = toSet(moduleConceptSlugs);
  const errors: string[] = [];
  const asked = new Set<string>();

  for (const item of quiz.items) {
    for (const slug of item.concepts) {
      if (module.has(slug)) asked.add(slug);
      else {
        errors.push(
          `quiz item '${item.id}' covers concept '${slug}' which is not in this module; use only ${[...module].join(", ")}`,
        );
      }
    }
  }
  const missing = [...module].filter((slug) => !asked.has(slug));
  if (missing.length > 0) {
    errors.push(`no quiz item covers these module concepts: ${missing.join(", ")}`);
  }

  const total = quiz.items.length;
  if (total > 0) {
    const writtenKinds = new Set(["short_answer", "explain_why", "code_challenge"]);
    const written = quiz.items.filter((i) => writtenKinds.has(i.kind)).length;
    const mc = quiz.items.filter((i) => i.kind === "multiple_choice").length;
    const code = quiz.items.filter((i) => i.kind === "code_challenge").length;
    const predictOutput = quiz.items.filter((i) => i.kind === "predict_output").length;
    const multiSelect = quiz.items.filter((i) => i.kind === "multi_select").length;
    if (written / total < ASSESSMENT_MIX.minWrittenShare) {
      errors.push(
        `only ${written} of ${total} items are short_answer, explain_why or code_challenge; at least ${ASSESSMENT_MIX.minWrittenShare * 100}% must be written`,
      );
    }
    if (mc / total > ASSESSMENT_MIX.maxMultipleChoiceShare) {
      errors.push(
        `${mc} of ${total} items are multiple_choice; at most ${ASSESSMENT_MIX.maxMultipleChoiceShare * 100}% may be`,
      );
    }
    const recall = mc + multiSelect + predictOutput;
    if (recall / total > ASSESSMENT_MIX.maxRecallShare) {
      errors.push(
        `${recall} of ${total} items are multiple_choice, multi_select or predict_output; at most ${Math.round(ASSESSMENT_MIX.maxRecallShare * 100)}% may be`,
      );
    }
    if (!options.topicLanguage && predictOutput > 0) {
      errors.push(
        `${predictOutput} items are predict_output but this topic has no code language; use other kinds`,
      );
    }
    const { minItems, maxShare } = ASSESSMENT_MIX.codeChallenge;
    if (options.topicLanguage) {
      if (code < minItems) {
        errors.push(
          `this is a ${options.topicLanguage} topic, so include at least ${minItems} code_challenge item; there are none`,
        );
      }
      if (code / total > maxShare) {
        errors.push(
          `${code} of ${total} items are code_challenge; at most ${maxShare * 100}% may be`,
        );
      }
    } else if (code > 0) {
      errors.push(
        `${code} items are code_challenge but this topic has no code language; use other kinds`,
      );
    }
  }
  return errors;
}

/**
 * Lessons for one module: every module concept is taught by at least one lesson and no lesson
 * names a concept from outside the module, every cited chunk is allowed, a section that is not
 * beyond_source cites at least one chunk (a beyond_source section may cite none), and lesson
 * titles are unique (ignoring case).
 */
export function checkLessons(
  lessons: Lessons,
  moduleConceptSlugs: IdSet,
  allowedChunkIds: IdSet,
): string[] {
  const module = toSet(moduleConceptSlugs);
  const allowed = toSet(allowedChunkIds);
  const errors: string[] = [];
  const taught = new Set<string>();
  const titles = new Set<string>();

  for (const [i, lesson] of lessons.lessons.entries()) {
    const label = `lesson ${i + 1} ('${lesson.title}')`;
    const key = lesson.title.trim().toLowerCase();
    if (titles.has(key))
      errors.push(`${label} repeats an earlier lesson title; titles must be unique`);
    titles.add(key);

    for (const slug of lesson.concept_slugs) {
      if (module.has(slug)) taught.add(slug);
      else {
        errors.push(
          `${label} lists concept '${slug}' which is not in this module; valid slugs are ${[...module].join(", ")}`,
        );
      }
    }

    for (const section of lesson.sections) {
      const where = `section '${section.heading}' of ${label}`;
      for (const chunkId of section.anchors) {
        if (!allowed.has(chunkId)) {
          errors.push(
            `${where} cites unknown chunk ${chunkId}; valid ids are ${describeValidIds(allowed)}`,
          );
        }
      }
      if (section.anchors.length === 0 && !section.beyond_source) {
        errors.push(
          `${where} has no citation; cite the chunk it is based on, or set beyond_source to true if it is written from general knowledge`,
        );
      }
    }
  }

  const missing = [...module].filter((slug) => !taught.has(slug));
  if (missing.length > 0) {
    errors.push(`no lesson teaches these module concepts: ${missing.join(", ")}`);
  }
  return errors;
}
