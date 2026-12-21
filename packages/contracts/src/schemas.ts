// Single place that imports the schema files. Everything else goes through this registry.
import chunk from "../../../schemas/chunk.schema.json" with { type: "json" };
import capture from "../../../schemas/capture.schema.json" with { type: "json" };
import conceptMap from "../../../schemas/concept-map.schema.json" with { type: "json" };
import gradingResult from "../../../schemas/grading-result.schema.json" with { type: "json" };
import lessons from "../../../schemas/lessons.schema.json" with { type: "json" };
import learningPath from "../../../schemas/learning-path.schema.json" with { type: "json" };
import project from "../../../schemas/project.schema.json" with { type: "json" };
import quiz from "../../../schemas/quiz.schema.json" with { type: "json" };
import studyGuide from "../../../schemas/study-guide.schema.json" with { type: "json" };
import type {
  CapturePayload,
  Chunk,
  ConceptMap,
  GradingResult,
  LearningPath,
  Lessons,
  Project,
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
};

export const SCHEMA_IDS = Object.keys(SCHEMAS) as SchemaId[];

/** The `$id` of a schema, which is also its file name under `schemas/`. */
export function schemaFileName(id: SchemaId): string {
  return `${id}.schema.json`;
}
