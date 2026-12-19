CREATE TYPE "public"."quiz_status" AS ENUM('none', 'generating', 'ready', 'failed');--> statement-breakpoint
ALTER TABLE "path_modules" ADD COLUMN "quiz_status" "quiz_status" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "path_modules" ADD COLUMN "quiz_error" text;