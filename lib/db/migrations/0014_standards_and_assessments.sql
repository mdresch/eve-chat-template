-- Phase 4A Slice 2: Standards & Compliance Registry + strictly immutable assessment tables.
CREATE TABLE IF NOT EXISTS "standard_package" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text REFERENCES "public"."user"("id") ON DELETE cascade,
	"is_system" boolean DEFAULT false NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"edition" text NOT NULL,
	"issuing_authority" text NOT NULL,
	"conformance_mode" text NOT NULL,
	"source_edition_ref" text NOT NULL,
	"content_origin" text NOT NULL,
	"license_notice" text,
	"review_status" text DEFAULT 'draft' NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"applicability_criteria" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"scoring_methodology" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"effective_date" timestamp with time zone,
	"superseded_by_id" text REFERENCES "public"."standard_package"("id") ON DELETE set null,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint
		WHERE conname = 'chk_standard_package_system_or_owner'
	) THEN
		ALTER TABLE "standard_package"
		ADD CONSTRAINT "chk_standard_package_system_or_owner"
		CHECK ("is_system" = true OR "user_id" IS NOT NULL);
	END IF;
END
$$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_standard_package_owner_slug_edition"
	ON "standard_package" USING btree (COALESCE("user_id", '__system__'), "slug", "edition");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_standard_package_status_mode"
	ON "standard_package" USING btree ("status", "conformance_mode");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "standard_control" (
	"id" text PRIMARY KEY NOT NULL,
	"package_id" text NOT NULL REFERENCES "public"."standard_package"("id") ON DELETE cascade,
	"control_code" text NOT NULL,
	"dimension" text NOT NULL,
	"category" text,
	"title" text NOT NULL,
	"authoritative_ref" text NOT NULL,
	"authoritative_text" text,
	"interpretation_summary" text NOT NULL,
	"assessment_questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"evidence_requirements" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"deterministic_rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"mandatory" boolean DEFAULT false NOT NULL,
	"severity" text DEFAULT 'medium' NOT NULL,
	"weight" numeric(6, 4) DEFAULT '1.0000' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_standard_control_package_code"
	ON "standard_control" USING btree ("package_id", "control_code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_standard_control_package_dim_mand"
	ON "standard_control" USING btree ("package_id", "dimension", "mandatory");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "standard_control_mapping" (
	"id" text PRIMARY KEY NOT NULL,
	"source_control_id" text NOT NULL REFERENCES "public"."standard_control"("id") ON DELETE cascade,
	"target_control_id" text NOT NULL REFERENCES "public"."standard_control"("id") ON DELETE cascade,
	"relationship" text NOT NULL,
	"rationale" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint
		WHERE conname = 'chk_standard_control_mapping_no_self'
	) THEN
		ALTER TABLE "standard_control_mapping"
		ADD CONSTRAINT "chk_standard_control_mapping_no_self"
		CHECK ("source_control_id" <> "target_control_id");
	END IF;
END
$$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_standard_control_mapping_pair"
	ON "standard_control_mapping" USING btree ("source_control_id", "target_control_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assessment_subject" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null,
	"subject_kind" text NOT NULL,
	"source_system" text NOT NULL,
	"internal_artifact_id" text REFERENCES "public"."workspace_artifact"("id") ON DELETE set null,
	"internal_version_id" text REFERENCES "public"."workspace_artifact_version"("id") ON DELETE set null,
	"attachment_id" text REFERENCES "public"."workspace_attachment"("id") ON DELETE set null,
	"external_id" text,
	"external_url" text,
	"external_version" text,
	"title" text NOT NULL,
	"content_hash" text NOT NULL,
	"bundle_manifest" jsonb,
	"retention_policy" text DEFAULT 'standard' NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_assessment_subject_user_source_ext"
	ON "assessment_subject" USING btree ("user_id", "source_system", "external_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_assessment_subject_user_hash"
	ON "assessment_subject" USING btree ("user_id", "content_hash");
--> statement-breakpoint
-- Strictly immutable point-in-time evaluation record. Mutable lifecycle state lives in assessment_run_status.
CREATE TABLE IF NOT EXISTS "assessment_run" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"workspace_id" text REFERENCES "public"."workspace"("id") ON DELETE set null,
	"subject_id" text NOT NULL REFERENCES "public"."assessment_subject"("id") ON DELETE cascade,
	"job_id" text REFERENCES "public"."workspace_job"("id") ON DELETE set null,
	"previous_run_id" text REFERENCES "public"."assessment_run"("id") ON DELETE set null,
	"package_ids" jsonb NOT NULL,
	"evidence_hashes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rubric_version" text DEFAULT '1.0' NOT NULL,
	"overall_verdict" text NOT NULL,
	"dimension_scores" jsonb NOT NULL,
	"confidence_score" numeric(5, 4) NOT NULL,
	"confidence_label" text NOT NULL,
	"maturity_level" integer,
	"cost_usd_estimated" numeric(12, 6) DEFAULT '0' NOT NULL,
	"model_breakdown" jsonb,
	"idempotency_key" text,
	"attestation" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_assessment_run_user_subject_created"
	ON "assessment_run" USING btree ("user_id", "subject_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_assessment_run_user_verdict_created"
	ON "assessment_run" USING btree ("user_id", "overall_verdict", "created_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_assessment_run_user_idempotency"
	ON "assessment_run" USING btree ("user_id", "idempotency_key")
	WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assessment_run_status" (
	"run_id" text PRIMARY KEY NOT NULL REFERENCES "public"."assessment_run"("id") ON DELETE cascade,
	"is_stale" boolean DEFAULT false NOT NULL,
	"stale_reason" jsonb,
	"superseded_by_run_id" text REFERENCES "public"."assessment_run"("id") ON DELETE set null,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_assessment_run_status_stale"
	ON "assessment_run_status" USING btree ("is_stale", "updated_at" DESC);
--> statement-breakpoint
-- Strictly immutable per-control automated finding. Human overrides append to assessment_finding_override.
CREATE TABLE IF NOT EXISTS "assessment_finding" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL REFERENCES "public"."assessment_run"("id") ON DELETE cascade,
	"package_id" text NOT NULL REFERENCES "public"."standard_package"("id"),
	"control_id" text NOT NULL REFERENCES "public"."standard_control"("id"),
	"verdict" text NOT NULL,
	"evaluator_tier" text NOT NULL,
	"score" numeric(5, 4),
	"maturity_level" integer,
	"applicability_rationale" text,
	"evidence_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gap_diagnosis" text,
	"remediation" text,
	"failure_bucket" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_assessment_finding_run_control"
	ON "assessment_finding" USING btree ("run_id", "control_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_assessment_finding_run_verdict_pkg"
	ON "assessment_finding" USING btree ("run_id", "verdict", "package_id");
--> statement-breakpoint
-- Strictly append-only human override ledger preserving original findings intact.
CREATE TABLE IF NOT EXISTS "assessment_finding_override" (
	"id" text PRIMARY KEY NOT NULL,
	"finding_id" text NOT NULL REFERENCES "public"."assessment_finding"("id") ON DELETE cascade,
	"override_verdict" text NOT NULL,
	"applicability_rationale" text NOT NULL,
	"overridden_by" text NOT NULL,
	"audit_event_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_assessment_finding_override_finding_created"
	ON "assessment_finding_override" USING btree ("finding_id", "created_at" DESC);
--> statement-breakpoint
-- Allow ON DELETE SET NULL on nullable FKs while rejecting any mutation to immutable assessment_run fields.
CREATE OR REPLACE FUNCTION "public"."reject_immutable_assessment_run_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NEW."id" IS DISTINCT FROM OLD."id"
		OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
		OR NEW."subject_id" IS DISTINCT FROM OLD."subject_id"
		OR NEW."package_ids" IS DISTINCT FROM OLD."package_ids"
		OR NEW."evidence_hashes" IS DISTINCT FROM OLD."evidence_hashes"
		OR NEW."rubric_version" IS DISTINCT FROM OLD."rubric_version"
		OR NEW."overall_verdict" IS DISTINCT FROM OLD."overall_verdict"
		OR NEW."dimension_scores" IS DISTINCT FROM OLD."dimension_scores"
		OR NEW."confidence_score" IS DISTINCT FROM OLD."confidence_score"
		OR NEW."confidence_label" IS DISTINCT FROM OLD."confidence_label"
		OR NEW."maturity_level" IS DISTINCT FROM OLD."maturity_level"
		OR NEW."cost_usd_estimated" IS DISTINCT FROM OLD."cost_usd_estimated"
		OR NEW."model_breakdown" IS DISTINCT FROM OLD."model_breakdown"
		OR NEW."idempotency_key" IS DISTINCT FROM OLD."idempotency_key"
		OR NEW."attestation" IS DISTINCT FROM OLD."attestation"
		OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
	THEN
		RAISE EXCEPTION 'assessment_run rows are immutable; record lifecycle changes in assessment_run_status'
			USING ERRCODE = '23514';
	END IF;

	IF (NEW."workspace_id" IS DISTINCT FROM OLD."workspace_id" AND NEW."workspace_id" IS NOT NULL)
		OR (NEW."job_id" IS DISTINCT FROM OLD."job_id" AND NEW."job_id" IS NOT NULL)
		OR (NEW."previous_run_id" IS DISTINCT FROM OLD."previous_run_id" AND NEW."previous_run_id" IS NOT NULL)
	THEN
		RAISE EXCEPTION 'assessment_run foreign keys may only be cleared to NULL by referential integrity actions'
			USING ERRCODE = '23514';
	END IF;

	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."reject_immutable_assessment_record_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	RAISE EXCEPTION '% rows are immutable and append-only', TG_TABLE_NAME
		USING ERRCODE = '23514';
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_assessment_run_immutable" ON "assessment_run";
--> statement-breakpoint
CREATE TRIGGER "trg_assessment_run_immutable"
BEFORE UPDATE ON "assessment_run"
FOR EACH ROW EXECUTE FUNCTION "public"."reject_immutable_assessment_run_update"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_assessment_finding_immutable" ON "assessment_finding";
--> statement-breakpoint
CREATE TRIGGER "trg_assessment_finding_immutable"
BEFORE UPDATE ON "assessment_finding"
FOR EACH ROW EXECUTE FUNCTION "public"."reject_immutable_assessment_record_update"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_assessment_finding_override_immutable" ON "assessment_finding_override";
--> statement-breakpoint
CREATE TRIGGER "trg_assessment_finding_override_immutable"
BEFORE UPDATE ON "assessment_finding_override"
FOR EACH ROW EXECUTE FUNCTION "public"."reject_immutable_assessment_record_update"();
