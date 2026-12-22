import { z } from "zod";

const DEFAULT_DATABASE_URL = "postgres://loopwise:loopwise@127.0.0.1:5433/loopwise";

const systemTimezone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const isValidTimezone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** z.coerce.boolean treats the string "false" as true, so parse booleans explicitly. */
const envBoolean = (fallback: boolean) =>
  z
    .enum(["true", "false", "1", "0"])
    .default(fallback ? "true" : "false")
    .transform((v) => v === "true" || v === "1");

const unitInterval = () => z.coerce.number().min(0).max(1);

const envSchema = z.object({
  APP_NAME: z.string().min(1).default("Loopwise"),
  DATABASE_URL: z.string().min(1).default(DEFAULT_DATABASE_URL),
  CLAUDE_MODEL_GENERATION: z.string().min(1).default("claude-opus-5-5"),
  CLAUDE_MODEL_GRADING: z.string().min(1).default("claude-sonnet-5-5"),
  CLAUDE_CLI_PATH: z.string().min(1).default("claude"),
  CLAUDE_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
  // The program research call browses the web, so it gets longer than a plain generation call.
  CLAUDE_RESEARCH_TIMEOUT_MS: z.coerce.number().int().positive().default(900_000),
  // Project reviews read code, so they get their own model setting (default: the generation model).
  CLAUDE_MODEL_REVIEW: z.string().min(1).default("claude-opus-5-5"),
  // The GitHub CLI used to copy a submitted repo with the owner's own login.
  LOOPWISE_GH_PATH: z.string().min(1).default("gh"),
  PROJECT_REPO_MAX_MB: z.coerce.number().int().positive().default(50),
  PROJECT_REVIEW_MAX_FILES: z.coerce.number().int().positive().default(200),
  PROJECT_REVIEW_MAX_BYTES: z.coerce.number().int().positive().default(400_000),
  GENERATION_CONCURRENCY: z.coerce.number().int().min(1).default(1),
  LOOPWISE_PORT: z.coerce.number().int().min(1).max(65535).default(3737),
  LOOPWISE_CAPTURE_TOKEN: z.string().optional(),
  LONG_SOURCE_TOKEN_THRESHOLD: z.coerce.number().int().positive().default(100_000),
  // Mastery gates (see docs/DECISIONS.md and progress/rules.ts).
  MASTERY_SCORE_THRESHOLD: unitInterval().default(0.8),
  MASTERY_MIN_DAYS: z.coerce.number().int().min(1).default(2),
  MASTERY_REQUIRE_WRITTEN: envBoolean(true),
  ASSESSMENT_PASS_MEAN: unitInterval().default(0.8),
  ASSESSMENT_PASS_CONCEPT_FLOOR: unitInterval().default(0.6),
  ASSESSMENT_RETAKE_COOLDOWN_HOURS: z.coerce.number().min(0).default(24),
  // Code challenges: shortest explanation (in words) a code submission may include.
  CODE_EXPLANATION_MIN_WORDS: z.coerce.number().int().min(1).default(15),
  // Spaced review (see review/schedule.ts and review/select.ts).
  REVIEW_SESSION_SIZE: z.coerce.number().int().min(1).default(10),
  REVIEW_DAILY_LIMIT: z.coerce.number().int().min(1).default(30),
  REVIEW_REUSE_MIN_DAYS: z.coerce.number().int().min(0).default(3),
  REVIEW_LAPSE_MISSES: z.coerce.number().int().min(1).default(2),
  FSRS_REQUEST_RETENTION: z.coerce.number().gt(0).lt(1).default(0.9),
  FSRS_MAXIMUM_INTERVAL_DAYS: z.coerce.number().int().min(1).default(365),
  STUDY_WEEKLY_GOAL_HOURS: z.coerce.number().positive().max(100).default(3),
  STUDY_GAP_MINUTES: z.coerce.number().positive().max(240).default(10),
  STUDY_LEAD_IN_MINUTES: z.coerce.number().min(0).max(60).default(2),
  LOOPWISE_TIMEZONE: z
    .string()
    .min(1)
    .refine(isValidTimezone, "must be an IANA time zone such as America/New_York")
    .default(systemTimezone),
});

export type MasteryRules = {
  /** Concept score needed (concept_mastery.score >= threshold). */
  scoreThreshold: number;
  /** Distinct local calendar days with a graded attempt. */
  minDays: number;
  /** At least one graded written (non-multiple-choice) answer. */
  requireWritten: boolean;
};

export type PassRules = {
  /** Overall mean, and the per-concept mean below which a concept is listed as weak. */
  passMean: number;
  /** Every concept's mean must be at least this, even when the overall mean passes. */
  conceptFloor: number;
};

export type ReviewConfig = {
  /** Items in one review session. */
  sessionSize: number;
  /** Most concepts offered per local day. */
  dailyLimit: number;
  /** An item answered within this many local days is not reused. */
  reuseMinDays: number;
  /** Consecutive review misses that flag a concept "needs work". */
  lapseMisses: number;
};

export type FsrsParams = {
  /** Target probability of recall when a review comes due. */
  requestRetention: number;
  /** Longest interval, in days. */
  maximumIntervalDays: number;
};

export type AppConfig = {
  appName: string;
  databaseUrl: string;
  models: { generation: string; grading: string; review: string };
  /** Project challenges: the GitHub CLI path and the repo fetch limits. */
  projects: { ghPath: string; repoMaxMb: number; reviewMaxFiles: number; reviewMaxBytes: number };
  claudeCliPath: string;
  claudeTimeoutMs: number;
  claudeResearchTimeoutMs: number;
  generationConcurrency: number;
  port: number;
  captureToken: string | undefined;
  longSourceTokenThreshold: number;
  mastery: MasteryRules;
  assessment: PassRules & { retakeCooldownHours: number };
  /** IANA zone that defines "a calendar day" for the distinct-days rule. */
  timezone: string;
  codeChallenges: { explanationMinWords: number };
  review: ReviewConfig;
  fsrs: FsrsParams;
  /** Study time is estimated from answer timestamps (lib/study-time.ts). */
  study: { weeklyGoalHours: number; gapMinutes: number; leadInMinutes: number };
};

let cached: AppConfig | undefined;

/** Parses and validates process.env once. Throws a readable error on invalid values. */
export function getConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (cached && env === process.env) return cached;

  // Empty strings in .env mean "unset" so defaults apply.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ""));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${problems}`);
  }

  const e = parsed.data;
  const config: AppConfig = {
    appName: e.APP_NAME,
    databaseUrl: e.DATABASE_URL,
    models: {
      generation: e.CLAUDE_MODEL_GENERATION,
      grading: e.CLAUDE_MODEL_GRADING,
      review: e.CLAUDE_MODEL_REVIEW,
    },
    projects: {
      ghPath: e.LOOPWISE_GH_PATH,
      repoMaxMb: e.PROJECT_REPO_MAX_MB,
      reviewMaxFiles: e.PROJECT_REVIEW_MAX_FILES,
      reviewMaxBytes: e.PROJECT_REVIEW_MAX_BYTES,
    },
    claudeCliPath: e.CLAUDE_CLI_PATH,
    claudeTimeoutMs: e.CLAUDE_TIMEOUT_MS,
    claudeResearchTimeoutMs: e.CLAUDE_RESEARCH_TIMEOUT_MS,
    generationConcurrency: e.GENERATION_CONCURRENCY,
    port: e.LOOPWISE_PORT,
    captureToken: e.LOOPWISE_CAPTURE_TOKEN,
    longSourceTokenThreshold: e.LONG_SOURCE_TOKEN_THRESHOLD,
    mastery: {
      scoreThreshold: e.MASTERY_SCORE_THRESHOLD,
      minDays: e.MASTERY_MIN_DAYS,
      requireWritten: e.MASTERY_REQUIRE_WRITTEN,
    },
    assessment: {
      passMean: e.ASSESSMENT_PASS_MEAN,
      conceptFloor: e.ASSESSMENT_PASS_CONCEPT_FLOOR,
      retakeCooldownHours: e.ASSESSMENT_RETAKE_COOLDOWN_HOURS,
    },
    timezone: e.LOOPWISE_TIMEZONE,
    codeChallenges: { explanationMinWords: e.CODE_EXPLANATION_MIN_WORDS },
    review: {
      sessionSize: e.REVIEW_SESSION_SIZE,
      dailyLimit: e.REVIEW_DAILY_LIMIT,
      reuseMinDays: e.REVIEW_REUSE_MIN_DAYS,
      lapseMisses: e.REVIEW_LAPSE_MISSES,
    },
    fsrs: {
      requestRetention: e.FSRS_REQUEST_RETENTION,
      maximumIntervalDays: e.FSRS_MAXIMUM_INTERVAL_DAYS,
    },
    study: {
      weeklyGoalHours: e.STUDY_WEEKLY_GOAL_HOURS,
      gapMinutes: e.STUDY_GAP_MINUTES,
      leadInMinutes: e.STUDY_LEAD_IN_MINUTES,
    },
  };
  if (env === process.env) cached = config;
  return config;
}
