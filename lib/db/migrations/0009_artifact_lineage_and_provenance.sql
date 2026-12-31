-- Keep workspace_artifact_version strictly immutable: no is_stale or stale_reason columns here.
ALTER TABLE "workspace_artifact_version" ADD COLUMN IF NOT EXISTS "source_chat_id" text REFERENCES "public"."chat"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "workspace_artifact_version" ADD COLUMN IF NOT EXISTS "source_turn_id" text;
--> statement-breakpoint
ALTER TABLE "workspace_artifact_version" ADD COLUMN IF NOT EXISTS "source_tool_call_id" text;
--> statement-breakpoint
ALTER TABLE "workspace_artifact_version" ADD COLUMN IF NOT EXISTS "run_id" text;
--> statement-breakpoint
ALTER TABLE "workspace_artifact_version" ADD COLUMN IF NOT EXISTS "actor_type" text DEFAULT 'human' NOT NULL;
--> statement-breakpoint
ALTER TABLE "workspace_artifact_version" ADD COLUMN IF NOT EXISTS "actor_id" text;
--> statement-breakpoint
ALTER TABLE "workspace_artifact_version" ADD COLUMN IF NOT EXISTS "content_hash" text;
--> statement-breakpoint
ALTER TABLE "workspace_artifact_version" ADD COLUMN IF NOT EXISTS "inputs_hash" text;
--> statement-breakpoint
ALTER TABLE "workspace_artifact_version" ADD COLUMN IF NOT EXISTS "schema_version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
-- Mutable staleness lives strictly on the workspace_artifact head.
ALTER TABLE "workspace_artifact" ADD COLUMN IF NOT EXISTS "is_stale" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "workspace_artifact" ADD COLUMN IF NOT EXISTS "stale_reason" jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "artifact_lineage_edge" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null,
	"source_artifact_id" text NOT NULL REFERENCES "public"."workspace_artifact"("id") ON DELETE cascade,
	"source_version_id" text REFERENCES "public"."workspace_artifact_version"("id") ON DELETE set null,
	"target_artifact_id" text REFERENCES "public"."workspace_artifact"("id") ON DELETE cascade,
	"target_version_id" text REFERENCES "public"."workspace_artifact_version"("id") ON DELETE set null,
	"relation_type" text NOT NULL,
	"external_url" text,
	"external_system" text,
	"turn_id" text,
	"note" text,
	"valid_from" timestamp,
	"valid_to" timestamp,
	"world_valid_from" timestamp,
	"world_valid_to" timestamp,
	"created_by" text DEFAULT 'human' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lineage_user_source" ON "artifact_lineage_edge" USING btree ("user_id","source_artifact_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lineage_user_target" ON "artifact_lineage_edge" USING btree ("user_id","target_artifact_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lineage_user_workspace" ON "artifact_lineage_edge" USING btree ("user_id","workspace_id");
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint
		WHERE conname = 'chk_lineage_target_xor_external'
	) THEN
		ALTER TABLE "artifact_lineage_edge"
		ADD CONSTRAINT "chk_lineage_target_xor_external" CHECK (
			("relation_type" = 'published_to' AND "target_artifact_id" IS NULL AND "external_url" IS NOT NULL)
			OR
			("relation_type" <> 'published_to' AND "target_artifact_id" IS NOT NULL AND "external_url" IS NULL AND "source_artifact_id" <> "target_artifact_id")
		);
	END IF;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."compute_lineage_inputs_hash"(upstream_hashes text[])
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
	SELECT CASE
		WHEN normalized.body IS NULL OR normalized.body = '' THEN NULL
		ELSE ENCODE(sha256(convert_to(normalized.body, 'UTF8')), 'hex')
	END
	FROM (
		SELECT STRING_AGG(
			OCTET_LENGTH(dedup.h)::text || ':' || dedup.h,
			E'\n'
			ORDER BY dedup.h COLLATE "C"
		) AS body
		FROM (
			SELECT DISTINCT LOWER(BTRIM(raw_h)) AS h
			FROM UNNEST(COALESCE(upstream_hashes, ARRAY[]::text[])) AS raw_h
			WHERE raw_h IS NOT NULL AND BTRIM(raw_h) <> ''
		) AS dedup
	) AS normalized;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."enforce_artifact_lineage_dag"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	v_has_cycle boolean := false;
	v_depth_overflow boolean := false;
BEGIN
	IF NEW."relation_type" NOT IN ('derived_from', 'embedded_in', 'generated_from_attachment')
		OR NEW."target_artifact_id" IS NULL THEN
		RETURN NEW;
	END IF;

	IF NEW."source_artifact_id" = NEW."target_artifact_id" THEN
		RAISE EXCEPTION 'Self-link rejected for artifact %', NEW."source_artifact_id"
			USING ERRCODE = '23514';
	END IF;

	-- Serialize DAG validation per tenant so concurrent opposite-direction
	-- inserts (A -> B and B -> A) under READ COMMITTED cannot introduce cycles.
	PERFORM pg_advisory_xact_lock(hashtext('lineage:' || NEW."user_id"));

	WITH RECURSIVE walk("node_id", "depth") AS (
		SELECT NEW."target_artifact_id", 1
		UNION ALL
		SELECT e."target_artifact_id", w."depth" + 1
		FROM walk w
		INNER JOIN "public"."artifact_lineage_edge" e
			ON e."source_artifact_id" = w."node_id"
			AND e."user_id" = NEW."user_id"
			AND e."relation_type" IN ('derived_from', 'embedded_in', 'generated_from_attachment')
			AND e."target_artifact_id" IS NOT NULL
			AND (TG_OP <> 'UPDATE' OR e."id" <> NEW."id")
		WHERE w."depth" < 32
	)
	SELECT
		EXISTS(SELECT 1 FROM walk WHERE "node_id" = NEW."source_artifact_id"),
		EXISTS(SELECT 1 FROM walk WHERE "depth" >= 32)
	INTO v_has_cycle, v_depth_overflow;

	IF v_has_cycle THEN
		RAISE EXCEPTION 'Lineage cycle detected for edge % -> %', NEW."source_artifact_id", NEW."target_artifact_id"
			USING ERRCODE = '23514';
	END IF;

	IF v_depth_overflow THEN
		RAISE EXCEPTION 'Lineage DAG depth limit (32) exceeded for edge % -> %', NEW."source_artifact_id", NEW."target_artifact_id"
			USING ERRCODE = '23514';
	END IF;

	RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_artifact_lineage_edge_dag_guard" ON "artifact_lineage_edge";
--> statement-breakpoint
CREATE TRIGGER "trg_artifact_lineage_edge_dag_guard"
BEFORE INSERT OR UPDATE ON "artifact_lineage_edge"
FOR EACH ROW EXECUTE FUNCTION "public"."enforce_artifact_lineage_dag"();
