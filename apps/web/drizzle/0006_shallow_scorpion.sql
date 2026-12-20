CREATE TYPE "public"."library_kind" AS ENUM('article', 'youtube', 'pdf');--> statement-breakpoint
CREATE TYPE "public"."library_origin" AS ENUM('owner', 'starter_pack', 'research');--> statement-breakpoint
CREATE TYPE "public"."library_status" AS ENUM('proposed', 'approved', 'rejected', 'archived');--> statement-breakpoint
CREATE TABLE "library_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"kind" "library_kind" NOT NULL,
	"domain" text NOT NULL,
	"subjects" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text,
	"status" "library_status" NOT NULL,
	"origin" "library_origin" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "library_source_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "library_sources_url_uq" ON "library_sources" USING btree ("url");--> statement-breakpoint
CREATE INDEX "library_sources_subjects_gin" ON "library_sources" USING gin ("subjects");--> statement-breakpoint
CREATE INDEX "library_sources_status_idx" ON "library_sources" USING btree ("status");--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_library_source_id_library_sources_id_fk" FOREIGN KEY ("library_source_id") REFERENCES "public"."library_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sources_library_source_id_idx" ON "sources" USING btree ("library_source_id");