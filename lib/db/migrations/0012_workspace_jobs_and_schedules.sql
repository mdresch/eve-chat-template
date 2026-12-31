CREATE TABLE IF NOT EXISTS "workspace_job" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "workspace_id" text REFERENCES "workspace"("id") ON DELETE set null,
  "chat_id" text REFERENCES "chat"("id") ON DELETE set null,
  "eve_session_id" text,
  "workflow_run_id" text,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "status" text NOT NULL DEFAULT 'queued',
  "run_contract" jsonb NOT NULL,
  "progress_current" integer NOT NULL DEFAULT 0,
  "progress_total" integer NOT NULL DEFAULT 0,
  "failure_class" text,
  "idempotency_key" text,
  "cost_usd_estimated" numeric(12, 6) NOT NULL DEFAULT '0',
  "token_usage" jsonb,
  "pending_approval" jsonb,
  "checkpoints" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "output_artifact_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "credential_revoked" text,
  "sandbox_deleted" text,
  "cron_expression" text,
  "next_run_at" timestamp with time zone,
  "last_run_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_workspace_job_user_status_updated"
  ON "workspace_job" ("user_id", "status", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_workspace_job_workspace_updated"
  ON "workspace_job" ("workspace_id", "updated_at" DESC);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_workspace_job_user_idempotency"
  ON "workspace_job" ("user_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "workspace_external_publish" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "workspace_id" text REFERENCES "workspace"("id") ON DELETE set null,
  "artifact_id" text NOT NULL REFERENCES "workspace_artifact"("id") ON DELETE cascade,
  "version_id" text REFERENCES "workspace_artifact_version"("id") ON DELETE set null,
  "job_id" text REFERENCES "workspace_job"("id") ON DELETE set null,
  "target_system" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "external_url" text,
  "external_id" text,
  "status" text NOT NULL DEFAULT 'pending',
  "lineage_edge_id" text REFERENCES "artifact_lineage_edge"("id") ON DELETE set null,
  "openlineage_event" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_workspace_publish_user_idempotency"
  ON "workspace_external_publish" ("user_id", "idempotency_key");

CREATE INDEX IF NOT EXISTS "idx_workspace_publish_artifact"
  ON "workspace_external_publish" ("artifact_id", "created_at" DESC);
