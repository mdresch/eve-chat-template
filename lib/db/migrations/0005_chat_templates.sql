CREATE TABLE IF NOT EXISTS "chat_template" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"category" text,
	"active_version_id" text,
	"experiment_version_id" text,
	"experiment_traffic_pct" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "chat_template_version" (
	"id" text PRIMARY KEY NOT NULL,
	"template_id" text NOT NULL REFERENCES "public"."chat_template"("id") ON DELETE cascade,
	"version_number" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"body" text NOT NULL,
	"parameters_schema" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tool_calls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"hints" jsonb,
	"changelog" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_chat_template_user_slug" ON "chat_template" USING btree ("user_id","slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_chat_template_user_updated" ON "chat_template" USING btree ("user_id","updated_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_chat_template_version_num" ON "chat_template_version" USING btree ("template_id","version_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_chat_template_version_template" ON "chat_template_version" USING btree ("template_id");
