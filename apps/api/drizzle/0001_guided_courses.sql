CREATE TABLE "guided_courses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"draft" jsonb NOT NULL,
	"published_version" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guided_courses_slug_unique" UNIQUE("slug"),
	CONSTRAINT "guided_courses_slug_check" CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "guided_revision_check" CHECK (revision > 0 and published_version between 1 and revision)
);
--> statement-breakpoint
CREATE TABLE "guided_enrollments" (
	"user_id" text NOT NULL,
	"course_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guided_enrollments_user_id_course_id_pk" PRIMARY KEY("user_id","course_id")
);
--> statement-breakpoint
CREATE TABLE "guided_progress" (
	"user_id" text NOT NULL,
	"course_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"checked" integer[] DEFAULT '{}' NOT NULL,
	"position_seconds" integer,
	"completed_at" timestamp with time zone,
	CONSTRAINT "guided_progress_user_id_course_id_step_id_pk" PRIMARY KEY("user_id","course_id","step_id"),
	CONSTRAINT "guided_position_check" CHECK (position_seconds >= 0)
);
--> statement-breakpoint
CREATE TABLE "guided_versions" (
	"course_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"outline" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guided_versions_course_id_version_pk" PRIMARY KEY("course_id","version")
);
--> statement-breakpoint
ALTER TABLE "guided_enrollments" ADD CONSTRAINT "guided_enrollments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guided_enrollments" ADD CONSTRAINT "guided_enrollments_course_id_version_guided_versions_course_id_version_fk" FOREIGN KEY ("course_id","version") REFERENCES "public"."guided_versions"("course_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guided_progress" ADD CONSTRAINT "guided_progress_user_id_course_id_guided_enrollments_user_id_course_id_fk" FOREIGN KEY ("user_id","course_id") REFERENCES "public"."guided_enrollments"("user_id","course_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guided_versions" ADD CONSTRAINT "guided_versions_course_id_guided_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."guided_courses"("id") ON DELETE no action ON UPDATE no action;