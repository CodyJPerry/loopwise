CREATE TYPE "public"."activity_mode" AS ENUM('quiz', 'project', 'teach_back', 'predict', 'find_bug', 'misconception', 'synthesis');--> statement-breakpoint
CREATE TYPE "public"."anchor_kind" AS ENUM('time', 'page', 'heading', 'paragraph', 'section');--> statement-breakpoint
CREATE TYPE "public"."depth" AS ENUM('skim', 'learn', 'master');--> statement-breakpoint
CREATE TYPE "public"."edge_kind" AS ENUM('prerequisite', 'related', 'contrasts');--> statement-breakpoint
CREATE TYPE "public"."generation_status" AS ENUM('idle', 'mapping', 'pathing', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."source_origin" AS ENUM('url', 'upload', 'paste', 'extension');--> statement-breakpoint
CREATE TYPE "public"."source_status" AS ENUM('pending', 'fetching', 'needs_transcript', 'chunking', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."source_type" AS ENUM('article', 'youtube', 'pdf', 'text', 'capture');--> statement-breakpoint
CREATE TABLE "activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module_id" uuid NOT NULL,
	"mode" "activity_mode" DEFAULT 'quiz' NOT NULL,
	"payload" jsonb NOT NULL,
	"difficulty" integer NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activities_module_position_uq" UNIQUE("module_id","position")
);
--> statement-breakpoint
CREATE TABLE "activity_concepts" (
	"activity_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	CONSTRAINT "activity_concepts_activity_id_concept_id_pk" PRIMARY KEY("activity_id","concept_id")
);
--> statement-breakpoint
CREATE TABLE "attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"activity_id" uuid NOT NULL,
	"response" jsonb NOT NULL,
	"score" real NOT NULL,
	"feedback" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "concept_edges" (
	"from_concept_id" uuid NOT NULL,
	"to_concept_id" uuid NOT NULL,
	"kind" "edge_kind" NOT NULL,
	CONSTRAINT "concept_edges_from_concept_id_to_concept_id_kind_pk" PRIMARY KEY("from_concept_id","to_concept_id","kind")
);
--> statement-breakpoint
CREATE TABLE "concept_mastery" (
	"concept_id" uuid PRIMARY KEY NOT NULL,
	"score" real DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"stability" real,
	"difficulty" real,
	"due_at" timestamp with time zone,
	"last_reviewed_at" timestamp with time zone,
	"reps" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "concept_sources" (
	"concept_id" uuid NOT NULL,
	"chunk_id" uuid NOT NULL,
	CONSTRAINT "concept_sources_concept_id_chunk_id_pk" PRIMARY KEY("concept_id","chunk_id")
);
--> statement-breakpoint
CREATE TABLE "concepts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"summary" text NOT NULL,
	"difficulty" integer NOT NULL,
	"beyond_source" boolean DEFAULT false NOT NULL,
	CONSTRAINT "concepts_topic_slug_uq" UNIQUE("topic_id","slug")
);
--> statement-breakpoint
CREATE TABLE "generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic_id" uuid NOT NULL,
	"module_id" uuid,
	"stage" text NOT NULL,
	"prompt_version" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"validation_ok" boolean NOT NULL,
	"validation_errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "learning_paths" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_paths_topic_version_uq" UNIQUE("topic_id","version")
);
--> statement-breakpoint
CREATE TABLE "learning_topics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"depth" "depth" DEFAULT 'learn' NOT NULL,
	"goal" text,
	"generation_status" "generation_status" DEFAULT 'idle' NOT NULL,
	"generation_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "misconceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"concept_id" uuid NOT NULL,
	"statement" text NOT NULL,
	"correction" text NOT NULL,
	"chunk_id" uuid
);
--> statement-breakpoint
CREATE TABLE "module_concepts" (
	"module_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	CONSTRAINT "module_concepts_module_id_concept_id_pk" PRIMARY KEY("module_id","concept_id")
);
--> statement-breakpoint
CREATE TABLE "path_modules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"path_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"goal" text NOT NULL,
	CONSTRAINT "path_modules_path_position_uq" UNIQUE("path_id","position")
);
--> statement-breakpoint
CREATE TABLE "source_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"anchor_kind" "anchor_kind" NOT NULL,
	"anchor_label" text NOT NULL,
	"anchor_value" text NOT NULL,
	"text" text NOT NULL,
	"token_count" integer NOT NULL,
	CONSTRAINT "source_chunks_source_position_uq" UNIQUE("source_id","position")
);
--> statement-breakpoint
CREATE TABLE "sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic_id" uuid NOT NULL,
	"type" "source_type" NOT NULL,
	"origin" "source_origin" NOT NULL,
	"url" text,
	"title" text,
	"status" "source_status" DEFAULT 'pending' NOT NULL,
	"error" text,
	"content" text,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ingested_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_module_id_path_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."path_modules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_concepts" ADD CONSTRAINT "activity_concepts_activity_id_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_concepts" ADD CONSTRAINT "activity_concepts_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_activity_id_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_edges" ADD CONSTRAINT "concept_edges_from_concept_id_concepts_id_fk" FOREIGN KEY ("from_concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_edges" ADD CONSTRAINT "concept_edges_to_concept_id_concepts_id_fk" FOREIGN KEY ("to_concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_mastery" ADD CONSTRAINT "concept_mastery_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_sources" ADD CONSTRAINT "concept_sources_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_sources" ADD CONSTRAINT "concept_sources_chunk_id_source_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."source_chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concepts" ADD CONSTRAINT "concepts_topic_id_learning_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."learning_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_topic_id_learning_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."learning_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_module_id_path_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."path_modules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_paths" ADD CONSTRAINT "learning_paths_topic_id_learning_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."learning_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconceptions" ADD CONSTRAINT "misconceptions_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconceptions" ADD CONSTRAINT "misconceptions_chunk_id_source_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."source_chunks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_concepts" ADD CONSTRAINT "module_concepts_module_id_path_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."path_modules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_concepts" ADD CONSTRAINT "module_concepts_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "path_modules" ADD CONSTRAINT "path_modules_path_id_learning_paths_id_fk" FOREIGN KEY ("path_id") REFERENCES "public"."learning_paths"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_chunks" ADD CONSTRAINT "source_chunks_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_topic_id_learning_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."learning_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_concepts_concept_id_idx" ON "activity_concepts" USING btree ("concept_id");--> statement-breakpoint
CREATE INDEX "attempts_activity_id_idx" ON "attempts" USING btree ("activity_id");--> statement-breakpoint
CREATE INDEX "concept_edges_to_idx" ON "concept_edges" USING btree ("to_concept_id");--> statement-breakpoint
CREATE INDEX "concept_sources_chunk_id_idx" ON "concept_sources" USING btree ("chunk_id");--> statement-breakpoint
CREATE INDEX "generations_topic_id_idx" ON "generations" USING btree ("topic_id");--> statement-breakpoint
CREATE INDEX "misconceptions_concept_id_idx" ON "misconceptions" USING btree ("concept_id");--> statement-breakpoint
CREATE INDEX "module_concepts_concept_id_idx" ON "module_concepts" USING btree ("concept_id");--> statement-breakpoint
CREATE INDEX "sources_topic_id_idx" ON "sources" USING btree ("topic_id");