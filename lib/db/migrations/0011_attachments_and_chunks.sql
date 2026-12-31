CREATE TABLE IF NOT EXISTS "workspace_attachment" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null,
	"chat_id" text REFERENCES "public"."chat"("id") ON DELETE set null,
	"folder_path" text DEFAULT '/attachments' NOT NULL,
	"artifact_id" text REFERENCES "public"."workspace_artifact"("id") ON DELETE set null,
	"storage_provider" text DEFAULT 'vercel-blob' NOT NULL,
	"blob_pathname" text NOT NULL,
	"blob_url" text,
	"filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text,
	"parse_status" text DEFAULT 'pending' NOT NULL,
	"page_or_row_count" integer,
	"parser_name" text,
	"extracted_preview" text,
	"error_summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_attachment_user_created" ON "workspace_attachment" USING btree ("user_id","created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_attachment_workspace_created" ON "workspace_attachment" USING btree ("workspace_id","created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_chunk" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null,
	"attachment_id" text REFERENCES "public"."workspace_attachment"("id") ON DELETE cascade,
	"artifact_id" text REFERENCES "public"."workspace_artifact"("id") ON DELETE cascade,
	"version_id" text REFERENCES "public"."workspace_artifact_version"("id") ON DELETE set null,
	"ordinal" integer NOT NULL,
	"content" text NOT NULL,
	"token_count" integer DEFAULT 0 NOT NULL,
	"structured_data" jsonb,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"embedding" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_chunk_user_attachment_ordinal" ON "workspace_chunk" USING btree ("user_id","attachment_id","ordinal");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_chunk_user_workspace" ON "workspace_chunk" USING btree ("user_id","workspace_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_chunk_fts" ON "workspace_chunk" USING gin (to_tsvector('english', "content"));
