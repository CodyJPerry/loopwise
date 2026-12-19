// Named filters for the three kinds of activity container that share the `activities` table:
//   initial practice quiz: practice_set_id and assessment_id both null (path_modules.quiz_status)
//   targeted / prescription practice set: practice_set_id set
//   assessment attempt: assessment_id set (mode 'assessment')
// A query that filters on module_id alone mixes all three, which leaks assessment items into
// practice reads. Use these instead of hand-written IS NULL clauses.
import { and, eq, isNull, type SQL } from "drizzle-orm";
import { activities } from "./schema";

/** The module's initial practice quiz only. */
export function initialPracticeActivities(): SQL {
  return and(isNull(activities.practiceSetId), isNull(activities.assessmentId))!;
}

/** Items of one practice set. */
export function practiceSetActivities(practiceSetId: string): SQL {
  return eq(activities.practiceSetId, practiceSetId);
}

/** Items of one assessment attempt. */
export function assessmentActivities(assessmentId: string): SQL {
  return eq(activities.assessmentId, assessmentId);
}

/** Every practice item (initial quiz and practice sets), never assessment items. */
export function practiceActivities(): SQL {
  return isNull(activities.assessmentId);
}
