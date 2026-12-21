CREATE TABLE "lesson_reads" (
	"lesson_id" uuid PRIMARY KEY NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lessons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lessons_module_position_uq" UNIQUE("module_id","position")
);
--> statement-breakpoint
CREATE TABLE "module_lessons" (
	"module_id" uuid PRIMARY KEY NOT NULL,
	"status" "artifact_status" DEFAULT 'generating' NOT NULL,
	"error" text,
	"prompt_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lesson_reads" ADD CONSTRAINT "lesson_reads_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_module_id_path_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."path_modules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "module_lessons" ADD CONSTRAINT "module_lessons_module_id_path_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."path_modules"("id") ON DELETE cascade ON UPDATE no action;