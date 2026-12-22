import type { Job } from "pg-boss";
import { QUEUES, type JobPayloads, type QueueName } from "../queues";
import { handleDraftProgram } from "./draft-program";
import { handleGenerateAssessment } from "./generate-assessment";
import { handleGenerateConceptMap } from "./generate-concept-map";
import { handleGenerateLearningPath } from "./generate-learning-path";
import { handleGenerateLessons } from "./generate-lessons";
import { handleGeneratePracticeSet } from "./generate-practice-set";
import { handleGenerateProjectBrief } from "./generate-project-brief";
import { handleGenerateQuiz } from "./generate-quiz";
import { handleGenerateStudyGuide } from "./generate-study-guide";
import { handleIngestSource } from "./ingest-source";
import { handleRedraftCourse } from "./redraft-course";
import { handleReplanProgram } from "./replan-program";
import { handleReviewProjectSubmission } from "./review-project-submission";

type Handlers = { [Q in QueueName]: (jobs: Job<JobPayloads[Q]>[]) => Promise<void> };

export const handlers: Handlers = {
  [QUEUES.ingestSource]: handleIngestSource,
  [QUEUES.generateConceptMap]: handleGenerateConceptMap,
  [QUEUES.generateLearningPath]: handleGenerateLearningPath,
  [QUEUES.generateQuiz]: handleGenerateQuiz,
  [QUEUES.generateStudyGuide]: handleGenerateStudyGuide,
  [QUEUES.generateAssessment]: handleGenerateAssessment,
  [QUEUES.generatePracticeSet]: handleGeneratePracticeSet,
  [QUEUES.generateLessons]: handleGenerateLessons,
  [QUEUES.draftProgram]: handleDraftProgram,
  [QUEUES.redraftCourse]: handleRedraftCourse,
  [QUEUES.replanProgram]: handleReplanProgram,
  [QUEUES.generateProjectBrief]: handleGenerateProjectBrief,
  [QUEUES.reviewProjectSubmission]: handleReviewProjectSubmission,
};
