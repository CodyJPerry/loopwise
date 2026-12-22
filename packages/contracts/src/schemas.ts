// Single place that imports the schema files. Everything else goes through this registry.
import chunk from "../../../schemas/chunk.schema.json" with { type: "json" };
import capture from "../../../schemas/capture.schema.json" with { type: "json" };
import conceptMap from "../../../schemas/concept-map.schema.json" with { type: "json" };
import gradingResult from "../../../schemas/grading-result.schema.json" with { type: "json" };
import courseRedraft from "../../../schemas/course-redraft.schema.json" with { type: "json" };
import lessons from "../../../schemas/lessons.schema.json" with { type: "json" };
import learningPath from "../../../schemas/learning-path.schema.json" with { type: "json" };
import programDraft from "../../../schemas/program-draft.schema.json" with { type: "json" };
import programReplan from "../../../schemas/program-replan.schema.json" with { type: "json" };
import programResearch from "../../../schemas/program-research.schema.json" with { type: "json" };
import projectBrief from "../../../schemas/project-brief.schema.json" with { type: "json" };
import projectReview from "../../../schemas/project-review.schema.json" with { type: "json" };
import project from "../../../schemas/project.schema.json" with { type: "json" };
import quiz from "../../../schemas/quiz.schema.json" with { type: "json" };
import studyGuide from "../../../schemas/study-guide.schema.json" with { type: "json" };
import type {
  CapturePayload,
  Chunk,
  ConceptMap,
  CourseRedraft,
  GradingResult,
  LearningPath,
  Lessons,
  ProgramDraft,
  ProgramReplan,
  ProgramResearch,
  Project,
  ProjectBrief,
  ProjectReview,
  Quiz,
  StudyGuide,
} from "./types";

export interface SchemaTypes {
  "concept-map": ConceptMap;
  "learning-path": LearningPath;
  quiz: Quiz;
  project: Project;
  chunk: Chunk;
  capture: CapturePayload;
  "grading-result": GradingResult;
  "study-guide": StudyGuide;
  lessons: Lessons;
  "program-research": ProgramResearch;
  "program-draft": ProgramDraft;
  "course-redraft": CourseRedraft;
  "program-replan": ProgramReplan;
  "project-brief": ProjectBrief;
  "project-review": ProjectReview;
}

export type SchemaId = keyof SchemaTypes;

export const SCHEMAS: Record<SchemaId, Record<string, unknown>> = {
  "concept-map": conceptMap,
  "learning-path": learningPath,
  quiz,
  project,
  chunk,
  capture,
  "grading-result": gradingResult,
  "study-guide": studyGuide,
  lessons,
  "program-research": programResearch,
  "program-draft": programDraft,
  "course-redraft": courseRedraft,
  "program-replan": programReplan,
  "project-brief": projectBrief,
  "project-review": projectReview,
};

export const SCHEMA_IDS = Object.keys(SCHEMAS) as SchemaId[];

/** The `$id` of a schema, which is also its file name under `schemas/`. */
export function schemaFileName(id: SchemaId): string {
  return `${id}.schema.json`;
}
