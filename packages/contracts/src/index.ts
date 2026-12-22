// Public API of the contracts package. Node entry point (server, worker, scripts).
// The Chrome extension should import from "contracts/capture" instead: it has no Ajv code
// generation (MV3 CSP forbids eval) and no Node-only dependencies.
export * from "./types";
export { SCHEMA_IDS, schemaFileName, type SchemaId, type SchemaTypes } from "./schemas";
export { validate, type ValidationResult } from "./validator";
export { validateCapture, type CaptureValidation } from "./capture";
export { dereferenceFor, type JsonSchema } from "./dereference";
export {
  checkConceptMap,
  checkLearningPath,
  checkQuiz,
  checkStudyGuide,
  checkLessons,
  MULTI_SELECT_OPTIONS,
  checkAssessmentCoverage,
  ASSESSMENT_MIX,
  type AssessmentCoverageOptions,
  findPrerequisiteCycle,
  describeValidIds,
  DEPTH_CONCEPT_RANGE,
  type ConceptMapCheckOptions,
} from "./semantic";
export { formatAjvErrors } from "./errors";
export {
  checkCodeChallenges,
  CODE_LANGUAGES,
  CODE_LIMITS,
  type CodeChallengeCheckOptions,
  type CodeLanguage,
  type CodeMode,
  type CodeTask,
} from "./code-challenge";
export {
  checkPredictOutputs,
  normalizeOutputLines,
  PREDICT_LIMITS,
  type PredictOutputCheckOptions,
} from "./predict-output";
export {
  analyzeProgramDraft,
  checkCourseRedraft,
  checkProgramDraft,
  checkProgramReplan,
  draftHoursBand,
  startsWithObjectiveVerb,
  DRAFT_BUDGET,
  DRAFT_HOURS_TOLERANCE,
  DRAFT_MAX_COURSES,
  OBJECTIVE_VERBS,
  type DraftAnalysis,
  type DraftCheckContext,
  type DraftDepth,
  type RedraftCheckContext,
  type ReplanCheckContext,
} from "./program-draft";
export {
  PROJECT_LIMITS,
  allowedDifficulties,
  checkProjectBrief,
  projectBriefNotes,
  MAX_STORY_CONCEPTS,
  checkProjectReview,
  isSafeWireframeSvg,
  maxProjectHours,
  type BriefCheckContext,
  type ProjectDepth,
  type ProjectKind,
  type ReviewCheckContext,
} from "./project";
