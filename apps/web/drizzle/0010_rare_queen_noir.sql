CREATE TYPE "public"."draft_status" AS ENUM('queued', 'researching', 'drafting', 'ready', 'failed', 'accepted', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."replan_status" AS ENUM('queued', 'running', 'ready', 'failed', 'accepted', 'dismissed');--> statement-breakpoint
CREATE TABLE "program_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject" text NOT NULL,
	"depth" "program_depth" NOT NULL,
	"intake" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"research_enabled" boolean DEFAULT true NOT NULL,
	"status" "draft_status" DEFAULT 'queued' NOT NULL,
	"research" jsonb,
	"draft" jsonb,
	"error" text,
	"redrafts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prompt_versions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"accepted_program_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "program_replans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"program_id" uuid NOT NULL,
	"after_course_id" uuid NOT NULL,
	"status" "replan_status" DEFAULT 'queued' NOT NULL,
	"proposal" jsonb,
	"error" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "program_courses" ADD COLUMN "objectives" jsonb;--> statement-breakpoint
ALTER TABLE "program_courses" ADD COLUMN "hours" integer;--> statement-breakpoint
ALTER TABLE "program_courses" ADD COLUMN "why_here" text;--> statement-breakpoint
ALTER TABLE "program_courses" ADD COLUMN "planned_source_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "goal_checks" jsonb;--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "drafted_from" uuid;--> statement-breakpoint
ALTER TABLE "program_drafts" ADD CONSTRAINT "program_drafts_accepted_program_id_programs_id_fk" FOREIGN KEY ("accepted_program_id") REFERENCES "public"."programs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_replans" ADD CONSTRAINT "program_replans_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_replans" ADD CONSTRAINT "program_replans_after_course_id_program_courses_id_fk" FOREIGN KEY ("after_course_id") REFERENCES "public"."program_courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "program_replans_after_course_uq" ON "program_replans" USING btree ("after_course_id") WHERE "program_replans"."status" <> 'failed';--> statement-breakpoint
CREATE INDEX "program_replans_program_id_idx" ON "program_replans" USING btree ("program_id");--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_drafted_from_program_drafts_id_fk" FOREIGN KEY ("drafted_from") REFERENCES "public"."program_drafts"("id") ON DELETE set null ON UPDATE no action;