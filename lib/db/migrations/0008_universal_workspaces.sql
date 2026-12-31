CREATE TABLE IF NOT EXISTS "workspace" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"visibility" text DEFAULT 'private' NOT NULL,
	"chat_visibility_default" text DEFAULT 'private' NOT NULL,
	"root_folder_path" text DEFAULT '/' NOT NULL,
	"instructions_md" text,
	"instructions_version" integer DEFAULT 1 NOT NULL,
	"exclude_account_memory" boolean DEFAULT false NOT NULL,
	"pinned_artifact_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allowed_connections" jsonb,
	"default_model_policy" jsonb,
	"default_sandbox_profile" jsonb,
	"archived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_workspace_user_slug" ON "workspace" USING btree ("user_id","slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_user_updated" ON "workspace" USING btree ("user_id","updated_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_memory_item" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL REFERENCES "public"."workspace"("id") ON DELETE cascade,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"store" text NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"source_chat_id" text REFERENCES "public"."chat"("id") ON DELETE set null,
	"source_turn_id" text,
	"source_artifact_id" text REFERENCES "public"."workspace_artifact"("id") ON DELETE set null,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_workspace_memory_unique" ON "workspace_memory_item" USING btree ("workspace_id","store","key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_memory_store_kind" ON "workspace_memory_item" USING btree ("workspace_id","store","kind");
--> statement-breakpoint
ALTER TABLE "chat" ADD COLUMN IF NOT EXISTS "workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_chat_workspace_updated" ON "chat" USING btree ("workspace_id","updated_at");
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ADD COLUMN IF NOT EXISTS "workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_artifact_workspace_updated" ON "workspace_artifact" USING btree ("workspace_id","updated_at");
