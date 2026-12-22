CREATE TYPE "public"."project_difficulty" AS ENUM('newbie', 'junior', 'intermediate', 'advanced', 'guru');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('generating', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."submission_status" AS ENUM('queued', 'fetching', 'reviewing', 'ready', 'failed');--> statement-breakpoint
CREATE TABLE "course_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"program_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" "project_status" DEFAULT 'generating' NOT NULL,
	"brief" jsonb,
	"difficulty" "project_difficulty",
	"met_at" timestamp with time zone,
	"error" text,
	"attempts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prompt_version" text,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_projects_kind_check" CHECK ("course_projects"."kind" in ('course', 'capstone'))
);
--> statement-breakpoint
CREATE TABLE "project_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"repo_owner" text NOT NULL,
	"repo_name" text NOT NULL,
	"ref" text,
	"commit_sha" text,
	"is_private" boolean,
	"live_url" text,
	"note" text,
	"status" "submission_status" DEFAULT 'queued' NOT NULL,
	"manifest" jsonb,
	"bundle" jsonb,
	"review" jsonb,
	"verdict" text,
	"required_met" integer,
	"required_total" integer,
	"error" text,
	"attempts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prompt_version" text,
	"model" text,
	"viewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_submissions_verdict_check" CHECK ("project_submissions"."verdict" is null or "project_submissions"."verdict" in ('met', 'not_yet'))
);
--> statement-breakpoint
ALTER TABLE "program_courses" ADD COLUMN "kind" text DEFAULT 'core' NOT NULL;--> statement-breakpoint
ALTER TABLE "course_projects" ADD CONSTRAINT "course_projects_course_id_program_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."program_courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_projects" ADD CONSTRAINT "course_projects_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_submissions" ADD CONSTRAINT "project_submissions_project_id_course_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."course_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "course_projects_course_id_uq" ON "course_projects" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "course_projects_program_id_idx" ON "course_projects" USING btree ("program_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_submissions_in_flight_uq" ON "project_submissions" USING btree ("project_id") WHERE "project_submissions"."status" in ('queued', 'fetching', 'reviewing');--> statement-breakpoint
CREATE INDEX "project_submissions_project_id_idx" ON "project_submissions" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "program_courses" ADD CONSTRAINT "program_courses_kind_check" CHECK ("program_courses"."kind" in ('core', 'capstone'));--> statement-breakpoint
-- Backfill: programs drafted earlier keep their capstone. Match the draft's capstone course to
-- the program's course by title (the title is the only stable link once courses were edited).
UPDATE "program_courses" AS pc
SET "kind" = 'capstone'
FROM "programs" AS p
JOIN "program_drafts" AS d ON d."id" = p."drafted_from"
CROSS JOIN LATERAL jsonb_array_elements(d."draft" -> 'courses') AS dc
WHERE pc."program_id" = p."id"
  AND dc ->> 'kind' = 'capstone'
  AND lower(trim(pc."title")) = lower(trim(dc ->> 'title'));
