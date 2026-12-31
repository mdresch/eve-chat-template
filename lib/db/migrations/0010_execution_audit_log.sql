CREATE TABLE IF NOT EXISTS "execution_audit_log" (
	"event_id" text PRIMARY KEY NOT NULL,
	"chain_seq" bigint NOT NULL,
	"event_time" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"observed_time" timestamp with time zone DEFAULT now() NOT NULL,
	"run_id" text,
	"trace_id" text,
	"span_id" text,
	"parent_id" text,
	"event_name" text NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"nonce" text NOT NULL,
	"tenant_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"agent_id" text,
	"agent_version" text,
	"active_role" text,
	"credential_id" text,
	"scopes" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"policy_id" text NOT NULL,
	"policy_version" text NOT NULL,
	"verdict" text NOT NULL,
	"risk_class" text NOT NULL,
	"approval_id" text,
	"approver_id" text,
	"approval_expiry" timestamp with time zone,
	"action_digest" text NOT NULL,
	"provider" text NOT NULL,
	"isolation_class" text NOT NULL,
	"image_digest" text,
	"repo_commit" text,
	"network_policy_version" text,
	"request_payload_hash" text,
	"retrieval_doc_ids" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"tool_or_cmd" text NOT NULL,
	"target" text,
	"sanitized_args_ref" text,
	"exit_code" integer,
	"duration_ms" integer,
	"affected_resources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"before_after_digests" jsonb,
	"produced_artifact_versions" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"error_class" text,
	"status" text NOT NULL,
	"termination_reason" text,
	"credential_revoked" text DEFAULT 'unknown' NOT NULL,
	"sandbox_deleted" text DEFAULT 'unknown' NOT NULL,
	"prev_event_hash" text NOT NULL,
	"event_hash" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_execution_audit_tenant_seq" ON "execution_audit_log" USING btree ("tenant_id","chain_seq");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_execution_audit_tenant_nonce" ON "execution_audit_log" USING btree ("tenant_id","nonce");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_execution_audit_tenant_time" ON "execution_audit_log" USING btree ("tenant_id","event_time" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_execution_audit_workspace_time" ON "execution_audit_log" USING btree ("workspace_id","event_time" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_chain_head" (
	"tenant_id" text PRIMARY KEY NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"head_seq" bigint DEFAULT 0 NOT NULL,
	"head_event_id" text NOT NULL,
	"head_event_hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_chain_anchor" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"head_seq" bigint NOT NULL,
	"head_event_hash" text NOT NULL,
	"anchor_target" text NOT NULL,
	"anchor_receipt" jsonb NOT NULL,
	"anchored_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_audit_chain_anchor_tenant_seq" ON "audit_chain_anchor" USING btree ("tenant_id","head_seq" DESC);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."compute_audit_event_hash"(
	p_schema_version integer,
	p_chain_seq bigint,
	p_event_id text,
	p_event_time timestamp with time zone,
	p_tenant_id text,
	p_actor_type text,
	p_actor_id text,
	p_event_name text,
	p_verdict text,
	p_risk_class text,
	p_action_digest text,
	p_provider text,
	p_isolation_class text,
	p_tool_or_cmd text,
	p_status text,
	p_prev_event_hash text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
	SELECT ENCODE(
		sha256(
			convert_to(
				ARRAY_TO_STRING(
					ARRAY[
						OCTET_LENGTH(convert_to('v' || p_schema_version::text, 'UTF8'))::text || ':' || ('v' || p_schema_version::text),
						OCTET_LENGTH(convert_to(p_chain_seq::text, 'UTF8'))::text || ':' || p_chain_seq::text,
						OCTET_LENGTH(convert_to(p_event_id, 'UTF8'))::text || ':' || p_event_id,
						OCTET_LENGTH(convert_to(TO_CHAR(date_trunc('milliseconds', p_event_time AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'UTF8'))::text || ':' || TO_CHAR(date_trunc('milliseconds', p_event_time AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
						OCTET_LENGTH(convert_to(p_tenant_id, 'UTF8'))::text || ':' || p_tenant_id,
						OCTET_LENGTH(convert_to(p_actor_type, 'UTF8'))::text || ':' || p_actor_type,
						OCTET_LENGTH(convert_to(p_actor_id, 'UTF8'))::text || ':' || p_actor_id,
						OCTET_LENGTH(convert_to(p_event_name, 'UTF8'))::text || ':' || p_event_name,
						OCTET_LENGTH(convert_to(p_verdict, 'UTF8'))::text || ':' || p_verdict,
						OCTET_LENGTH(convert_to(p_risk_class, 'UTF8'))::text || ':' || p_risk_class,
						OCTET_LENGTH(convert_to(p_action_digest, 'UTF8'))::text || ':' || p_action_digest,
						OCTET_LENGTH(convert_to(p_provider, 'UTF8'))::text || ':' || p_provider,
						OCTET_LENGTH(convert_to(p_isolation_class, 'UTF8'))::text || ':' || p_isolation_class,
						OCTET_LENGTH(convert_to(p_tool_or_cmd, 'UTF8'))::text || ':' || p_tool_or_cmd,
						OCTET_LENGTH(convert_to(p_status, 'UTF8'))::text || ':' || p_status,
						OCTET_LENGTH(convert_to(p_prev_event_hash, 'UTF8'))::text || ':' || p_prev_event_hash
					],
					'|'
				),
				'UTF8'
			)
		),
		'hex'
	);
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."assign_execution_audit_chain"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	v_prev_seq bigint;
	v_prev_hash text;
	v_genesis_hash text := REPEAT('0', 64);
BEGIN
	INSERT INTO "public"."audit_chain_head" ("tenant_id", "head_seq", "head_event_id", "head_event_hash", "updated_at")
	VALUES (NEW."tenant_id", 0, 'genesis', v_genesis_hash, now())
	ON CONFLICT ("tenant_id") DO NOTHING;

	-- Lock the tenant chain head row so concurrent audit inserts never fork.
	SELECT "head_seq", "head_event_hash"
	INTO v_prev_seq, v_prev_hash
	FROM "public"."audit_chain_head"
	WHERE "tenant_id" = NEW."tenant_id"
	FOR UPDATE;

	NEW."event_time" := date_trunc('milliseconds', COALESCE(NEW."event_time", now()));
	NEW."schema_version" := COALESCE(NEW."schema_version", 1);
	NEW."chain_seq" := v_prev_seq + 1;
	NEW."prev_event_hash" := v_prev_hash;
	NEW."event_hash" := "public"."compute_audit_event_hash"(
		NEW."schema_version",
		NEW."chain_seq",
		NEW."event_id",
		NEW."event_time",
		NEW."tenant_id",
		NEW."actor_type",
		NEW."actor_id",
		NEW."event_name",
		NEW."verdict",
		NEW."risk_class",
		NEW."action_digest",
		NEW."provider",
		NEW."isolation_class",
		NEW."tool_or_cmd",
		NEW."status",
		NEW."prev_event_hash"
	);

	UPDATE "public"."audit_chain_head"
	SET
		"head_seq" = NEW."chain_seq",
		"head_event_id" = NEW."event_id",
		"head_event_hash" = NEW."event_hash",
		"updated_at" = now()
	WHERE "tenant_id" = NEW."tenant_id";

	RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_execution_audit_log_chain" ON "execution_audit_log";
--> statement-breakpoint
CREATE TRIGGER "trg_execution_audit_log_chain"
BEFORE INSERT ON "execution_audit_log"
FOR EACH ROW EXECUTE FUNCTION "public"."assign_execution_audit_chain"();
