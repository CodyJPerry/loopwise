CREATE TYPE "public"."artifact_status" AS ENUM('generating', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."assessment_status" AS ENUM('generating', 'in_progress', 'passed', 'not_yet', 'failed');--> statement-breakpoint
CREATE TYPE "public"."practice_set_reason" AS ENUM('targeted', 'prescription');--> statement-breakpoint
ALTER TYPE "public"."activity_mode" ADD VALUE 'assessment';--> statement-breakpoint
CREATE TABLE "assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module_id" uuid NOT NULL,
	"attempt_number" integer NOT NULL,
	"status" "assessment_status" DEFAULT 'generating' NOT NULL,
	"error" text,
	"started_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"retake_available_at" timestamp with time zone,
	"summary" jsonb,
	"prescription" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessments_module_attempt_uq" UNIQUE("module_id","attempt_number")
);
--> statement-breakpoint
CREATE TABLE "practice_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module_id" uuid NOT NULL,
	"reason" "practice_set_reason" NOT NULL,
	"concept_ids" uuid[] NOT NULL,
	"assessment_id" uuid,
	"status" "artifact_status" DEFAULT 'generating' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "study_guides" (
	"module_id" uuid PRIMARY KEY NOT NULL,
	"status" "artifact_status" DEFAULT 'generating' NOT NULL,
	"error" text,
	"guide" jsonb,
	"prompt_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "activities" DROP CONSTRAINT "activities_module_position_uq";--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "practice_set_id" uuid;--> statement-breakpoint
ALTER TABLE "activities" ADD COLUMN "assessment_id" uuid;--> statement-breakpoint
ALTER TABLE "path_modules" ADD COLUMN "mastered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_module_id_path_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."path_modules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_sets" ADD CONSTRAINT "practice_sets_module_id_path_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."path_modules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_sets" ADD CONSTRAINT "practice_sets_assessment_id_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."assessments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_guides" ADD CONSTRAINT "study_guides_module_id_path_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."path_modules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assessments_one_active_per_module_idx" ON "assessments" USING btree ("module_id") WHERE "assessments"."status" in ('generating', 'in_progress');--> statement-breakpoint
CREATE INDEX "practice_sets_module_id_idx" ON "practice_sets" USING btree ("module_id");--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_practice_set_id_practice_sets_id_fk" FOREIGN KEY ("practice_set_id") REFERENCES "public"."practice_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_assessment_id_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."assessments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "activities_container_position_uq" ON "activities" USING btree ("module_id",coalesce("practice_set_id", "assessment_id", '00000000-0000-0000-0000-000000000000'::uuid),"position");--> statement-breakpoint
CREATE INDEX "activities_practice_set_id_idx" ON "activities" USING btree ("practice_set_id");--> statement-breakpoint
CREATE INDEX "activities_assessment_id_idx" ON "activities" USING btree ("assessment_id");--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_assessment_mode_iff_assessment_id" CHECK (("activities"."mode"::text = 'assessment') = ("activities"."assessment_id" is not null));