CREATE TYPE "public"."lesson_transcript_status" AS ENUM('pending', 'captured', 'needs_transcript', 'failed');--> statement-breakpoint
CREATE TABLE "program_lessons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"description" text,
	"start_seconds" integer,
	"end_seconds" integer,
	"watched_at" timestamp with time zone,
	"transcript_status" "lesson_transcript_status" DEFAULT 'pending' NOT NULL,
	"transcript" jsonb,
	"captured_at" timestamp with time zone,
	"source_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "program_lessons_course_position_uq" UNIQUE("course_id","position"),
	CONSTRAINT "program_lessons_course_url_uq" UNIQUE("course_id","url")
);
--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "companion_site" text;--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "companion_url" text;--> statement-breakpoint
ALTER TABLE "program_lessons" ADD CONSTRAINT "program_lessons_course_id_program_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."program_courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_lessons" ADD CONSTRAINT "program_lessons_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "program_lessons_course_id_idx" ON "program_lessons" USING btree ("course_id");--> statement-breakpoint
CREATE UNIQUE INDEX "programs_companion_url_uq" ON "programs" USING btree ("companion_url") WHERE "programs"."companion_url" is not null;