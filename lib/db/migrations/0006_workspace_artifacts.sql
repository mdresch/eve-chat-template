CREATE TABLE IF NOT EXISTS "workspace_artifact" (
	"id" text PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL REFERENCES "public"."chat"("id") ON DELETE cascade,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"active_version_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_artifact_version" (
	"id" text PRIMARY KEY NOT NULL,
	"artifact_id" text NOT NULL REFERENCES "public"."workspace_artifact"("id") ON DELETE cascade,
	"version_number" integer NOT NULL,
	"author" text DEFAULT 'user' NOT NULL,
	"content" jsonb NOT NULL,
	"summary" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_artifact_chat_updated" ON "workspace_artifact" USING btree ("chat_id","updated_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_artifact_user_updated" ON "workspace_artifact" USING btree ("user_id","updated_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_workspace_artifact_version_num" ON "workspace_artifact_version" USING btree ("artifact_id","version_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_artifact_version_artifact" ON "workspace_artifact_version" USING btree ("artifact_id");
