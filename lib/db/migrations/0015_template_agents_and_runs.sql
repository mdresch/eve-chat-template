-- Phase 4B: Extend chat_template_version with nullable agent spec columns
-- and add template_agent_run for closed-loop Template Agent execution tracking.
ALTER TABLE "chat_template_version" ADD COLUMN IF NOT EXISTS "agent_spec" jsonb;
--> statement-breakpoint
ALTER TABLE "chat_template_version" ADD COLUMN IF NOT EXISTS "rubric" jsonb;
--> statement-breakpoint
ALTER TABLE "chat_template_version" ADD COLUMN IF NOT EXISTS "assessment_config" jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "template_agent_run" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null,
	"template_id" text NOT NULL REFERENCES "public"."chat_template"("id") ON DELETE cascade,
	"template_version_id" text NOT NULL REFERENCES "public"."chat_template_version"("id") ON DELETE cascade,
	"variant" text NOT NULL,
	"job_id" text REFERENCES "public"."workspace_job"("id") ON DELETE set null,
	"context_readiness" jsonb NOT NULL,
	"artifact_id" text REFERENCES "public"."workspace_artifact"("id") ON DELETE set null,
	"initial_version_id" text,
	"final_version_id" text,
	"initial_assessment_id" text REFERENCES "public"."assessment_run"("id") ON DELETE set null,
	"final_assessment_id" text REFERENCES "public"."assessment_run"("id") ON DELETE set null,
	"refinement_iterations" integer DEFAULT 0 NOT NULL,
	"stop_reason" text,
	"total_cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_template_agent_run_user_tpl_created"
	ON "template_agent_run" USING btree ("user_id", "template_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_template_agent_run_version_variant"
	ON "template_agent_run" USING btree ("template_version_id", "variant");
