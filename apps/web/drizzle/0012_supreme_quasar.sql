ALTER TABLE "course_projects" ADD COLUMN "concept_keys" jsonb;--> statement-breakpoint
ALTER TABLE "project_submissions" ADD COLUMN "evidence_applied_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_submissions" ADD COLUMN "evidence_concepts" integer;--> statement-breakpoint
ALTER TABLE "project_submissions" ADD COLUMN "evidence_skipped" text;