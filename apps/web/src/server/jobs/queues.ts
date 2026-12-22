export const QUEUES = {
  ingestSource: "ingest-source",
  generateConceptMap: "generate-concept-map",
  generateLearningPath: "generate-learning-path",
  generateQuiz: "generate-quiz",
  generateStudyGuide: "generate-study-guide",
  generateAssessment: "generate-assessment",
  generatePracticeSet: "generate-practice-set",
  generateLessons: "generate-lessons",
  draftProgram: "draft-program",
  redraftCourse: "redraft-course",
  replanProgram: "replan-program",
  generateProjectBrief: "generate-project-brief",
  reviewProjectSubmission: "review-project-submission",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Job payloads. Handlers load everything else from the database by id. */
export type JobPayloads = {
  [QUEUES.ingestSource]: { sourceId: string };
  [QUEUES.generateConceptMap]: { topicId: string };
  [QUEUES.generateLearningPath]: { topicId: string };
  [QUEUES.generateQuiz]: { moduleId: string };
  [QUEUES.generateStudyGuide]: { moduleId: string };
  [QUEUES.generateAssessment]: { assessmentId: string };
  [QUEUES.generatePracticeSet]: { practiceSetId: string };
  [QUEUES.generateLessons]: { moduleId: string };
  [QUEUES.draftProgram]: { draftId: string };
  [QUEUES.redraftCourse]: { draftId: string; index: number; instruction?: string };
  [QUEUES.replanProgram]: { replanId: string };
  [QUEUES.generateProjectBrief]: { projectId: string };
  [QUEUES.reviewProjectSubmission]: { submissionId: string };
};
