CREATE TABLE IF NOT EXISTS "workspace_folder" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"path" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_workspace_folder_user_path" ON "workspace_folder" USING btree ("user_id","path");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_folder_user" ON "workspace_folder" USING btree ("user_id");
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ALTER COLUMN "chat_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "workspace_artifact" DROP CONSTRAINT IF EXISTS "workspace_artifact_chat_id_fkey";
--> statement-breakpoint
ALTER TABLE "workspace_artifact" DROP CONSTRAINT IF EXISTS "workspace_artifact_chat_id_chat_id_fk";
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ADD CONSTRAINT "workspace_artifact_chat_id_chat_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chat"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ADD COLUMN IF NOT EXISTS "folder_path" text DEFAULT '/' NOT NULL;
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ADD COLUMN IF NOT EXISTS "file_name" text;
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ADD COLUMN IF NOT EXISTS "starred" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ADD COLUMN IF NOT EXISTS "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
WITH computed AS (
	SELECT
		"id",
		"user_id",
		"folder_path",
		COALESCE(
			NULLIF(
				TRIM(BOTH '-' FROM LOWER(REGEXP_REPLACE("title", '[^a-zA-Z0-9]+', '-', 'g'))),
				''
			),
			'untitled'
		) AS base_stem,
		CASE "kind"
			WHEN 'document' THEN '.md'
			WHEN 'sheet' THEN '.sheet.json'
			WHEN 'slides' THEN '.slides.json'
			WHEN 'board' THEN '.board.json'
			WHEN 'media' THEN '.media.json'
			WHEN 'browser' THEN '.browser.json'
			ELSE '.json'
		END AS ext,
		"created_at"
	FROM "workspace_artifact"
),
numbered AS (
	SELECT
		"id",
		LEFT(base_stem, 80) AS stem,
		ext,
		ROW_NUMBER() OVER (
			PARTITION BY "user_id", "folder_path", LEFT(base_stem, 80), ext
			ORDER BY "created_at", "id"
		) AS rn
	FROM computed
)
UPDATE "workspace_artifact" AS wa
SET "file_name" = CASE
	WHEN n.rn = 1 THEN n.stem || n.ext
	ELSE n.stem || ' (' || n.rn::text || ')' || n.ext
END
FROM numbered AS n
WHERE wa."id" = n."id"
	AND wa."file_name" IS NULL;
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ALTER COLUMN "file_name" SET DEFAULT 'untitled.md';
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ALTER COLUMN "file_name" SET NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_workspace_artifact_user_path" ON "workspace_artifact" USING btree ("user_id","folder_path","file_name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_workspace_artifact_user_folder" ON "workspace_artifact" USING btree ("user_id","folder_path");
