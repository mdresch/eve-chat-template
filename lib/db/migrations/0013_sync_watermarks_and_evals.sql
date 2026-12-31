CREATE TABLE IF NOT EXISTS "sync_subscription" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "workspace_id" text REFERENCES "workspace"("id") ON DELETE set null,
  "artifact_id" text NOT NULL REFERENCES "workspace_artifact"("id") ON DELETE cascade,
  "external_system" text NOT NULL,
  "external_scope" text NOT NULL,
  "field_ownership" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "enabled" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_sync_subscription_user_artifact"
  ON "sync_subscription" ("user_id", "artifact_id");

CREATE TABLE IF NOT EXISTS "sync_watermark" (
  "subscription_id" text PRIMARY KEY NOT NULL REFERENCES "sync_subscription"("id") ON DELETE cascade,
  "cursor_token" text,
  "last_synced_at" timestamp with time zone,
  "last_status" text NOT NULL DEFAULT 'idle',
  "last_error" text
);

CREATE TABLE IF NOT EXISTS "sync_event_dedupe" (
  "event_id" text PRIMARY KEY NOT NULL,
  "subscription_id" text NOT NULL REFERENCES "sync_subscription"("id") ON DELETE cascade,
  "payload_hash" text NOT NULL,
  "correlation_id" text,
  "origin" text NOT NULL,
  "processed_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_sync_dedupe_sub_processed"
  ON "sync_event_dedupe" ("subscription_id", "processed_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_sync_dedupe_sub_corr"
  ON "sync_event_dedupe" ("subscription_id", "correlation_id");

CREATE TABLE IF NOT EXISTS "agent_eval_run" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "workspace_id" text REFERENCES "workspace"("id") ON DELETE set null,
  "suite_name" text NOT NULL,
  "topology" text NOT NULL,
  "model_breakdown" jsonb NOT NULL,
  "quality_score" numeric(6, 4) NOT NULL,
  "first_pass_success_rate" numeric(6, 4) NOT NULL DEFAULT '0',
  "manual_intervention_rate" numeric(6, 4) NOT NULL DEFAULT '0',
  "total_cost_usd" numeric(12, 6) NOT NULL,
  "duration_ms" integer NOT NULL,
  "graduated" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_agent_eval_run_user_suite"
  ON "agent_eval_run" ("user_id", "suite_name", "created_at" DESC);
