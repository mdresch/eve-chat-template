-- Phase 4C: Improvement Engine & Continuous Assurance tables.
CREATE TABLE IF NOT EXISTS "assessment_human_signal" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"assessment_run_id" text NOT NULL REFERENCES "public"."assessment_run"("id") ON DELETE cascade,
	"template_agent_run_id" text REFERENCES "public"."template_agent_run"("id") ON DELETE set null,
	"signal_type" text NOT NULL,
	"edit_distance_ratio" numeric(5, 4),
	"override_count" integer DEFAULT 0 NOT NULL,
	"citation_issue_count" integer DEFAULT 0 NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_assessment_human_signal_user_run"
	ON "assessment_human_signal" USING btree ("user_id", "assessment_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_assessment_human_signal_tar_type"
	ON "assessment_human_signal" USING btree ("template_agent_run_id", "signal_type");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "improvement_proposal" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null,
	"template_id" text REFERENCES "public"."chat_template"("id") ON DELETE set null,
	"package_id" text REFERENCES "public"."standard_package"("id") ON DELETE set null,
	"target_kind" text NOT NULL,
	"failure_bucket" text NOT NULL,
	"title" text NOT NULL,
	"rationale" text NOT NULL,
	"evidence_run_ids" jsonb NOT NULL,
	"proposed_payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_improvement_proposal_user_status_kind"
	ON "improvement_proposal" USING btree ("user_id", "status", "target_kind", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_improvement_proposal_template_status"
	ON "improvement_proposal" USING btree ("template_id", "status");
