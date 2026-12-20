ALTER TYPE "public"."practice_set_reason" ADD VALUE 'refresher';--> statement-breakpoint
ALTER TYPE "public"."practice_set_reason" ADD VALUE 'review';--> statement-breakpoint
CREATE TABLE "review_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"attempt_id" uuid,
	CONSTRAINT "review_items_session_position_unique" UNIQUE("session_id","position")
);
--> statement-breakpoint
CREATE TABLE "review_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic_id" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"planned_count" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "concept_mastery" ADD COLUMN "fsrs_state" smallint;--> statement-breakpoint
ALTER TABLE "concept_mastery" ADD COLUMN "lapses" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "concept_mastery" ADD COLUMN "enrolled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "concept_mastery" ADD COLUMN "review_misses" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "concept_mastery" ADD COLUMN "needs_work_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_session_id_review_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."review_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_activity_id_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_sessions" ADD CONSTRAINT "review_sessions_topic_id_learning_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."learning_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_items_concept_idx" ON "review_items" USING btree ("concept_id");--> statement-breakpoint
CREATE INDEX "review_sessions_open_idx" ON "review_sessions" USING btree ("completed_at");--> statement-breakpoint
CREATE INDEX "concept_mastery_due_idx" ON "concept_mastery" USING btree ("due_at") WHERE "concept_mastery"."enrolled_at" is not null;--> statement-breakpoint
ALTER TABLE "concept_mastery" ADD CONSTRAINT "concept_mastery_fsrs_state_check" CHECK ("concept_mastery"."fsrs_state" is null or "concept_mastery"."fsrs_state" between 0 and 3);