# Phase 4A — Standards registry & multidimensional assessment engine

> **Migration required:** `lib/db/migrations/0014_standards_and_assessments.sql` (manual idempotent SQL + append idx `14` to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** Universal Workspace v2.2 Phases 0a–3 ([README](../universal-workspace/README.md)).

## Objective

Build the **Standards & Assessment Engine** as an independent, shared platform service — decoupled from `chat_template` and individual agents — so `eve` can assess both internal workspace artifacts and external documents/bundles (from ADPA, RPAS, SharePoint/OneDrive, GitHub, Notion, Confluence, direct uploads, or CI/CD pipelines) against multiple versioned standards simultaneously.

---

## 1. Database schema (`0014_standards_and_assessments.sql`)

### `standard_package`

Versioned, reusable assessment package representing an external standard, regulatory regime, or internal organizational policy.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID or deterministic system slug-edition ID |
| `user_id` | `text FK -> user.id ON DELETE CASCADE` | Nullable strictly when `is_system = true` |
| `is_system` | `boolean NOT NULL DEFAULT false` | Global starter catalog vs. tenant custom package |
| `slug` | `text NOT NULL` | e.g., `iso-42001`, `nist-ai-rmf`, `eu-ai-act`, `internal-ai-policy` |
| `name` | `text NOT NULL` | Display title |
| `edition` | `text NOT NULL` | e.g., `2023`, `1.0`, `2.0`, `2026.1` |
| `issuing_authority` | `text NOT NULL` | e.g., `ISO/IEC`, `NIST`, `EU`, `Internal Governance` |
| `conformance_mode` | `text NOT NULL` | `"requirement_conformance" \| "regulatory_readiness" \| "guidance_alignment"` |
| `source_edition_ref` | `text NOT NULL` | Canonical edition/publication reference (e.g., `ISO/IEC 42001:2023`, `NIST AI 100-1 (Jan 2023)`) |
| `content_origin` | `text NOT NULL` | `"public_authoritative" \| "licensed_text" \| "internal_interpretation"` |
| `license_notice` | `text` | Required when `content_origin = "licensed_text"`; attribution/copyright boundary notice |
| `review_status` | `text NOT NULL DEFAULT 'draft'` | `"draft" \| "reviewed" \| "approved"` |
| `reviewed_by` | `text` | User ID of reviewer who verified applicability/interpretation |
| `reviewed_at` | `timestamp with time zone` | Timestamp of review approval |
| `applicability_criteria` | `jsonb NOT NULL DEFAULT '{}'` | Scope tags, artifact kinds, org/risk applicability rules |
| `scoring_methodology` | `jsonb NOT NULL` | Dimension weights, maturity descriptor anchors (Levels 1–5), mandatory gates |
| `effective_date` | `timestamp with time zone` | Date the edition takes effect |
| `superseded_by_id` | `text FK -> standard_package.id ON DELETE SET NULL` | Triggers staleness propagation on dependent assessments |
| `status` | `text NOT NULL DEFAULT 'active'` | `"draft" \| "active" \| "superseded" \| "archived"` |
| `created_at` / `updated_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Timestamps |

Indexes: `unique (COALESCE(user_id, '__system__'), slug, edition)`, `index (status, conformance_mode)`.

### `standard_control`

Individual requirement, control, obligation, or expected outcome inside a package version.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID or deterministic key |
| `package_id` | `text NOT NULL FK -> standard_package.id ON DELETE CASCADE` | Owning package edition |
| `control_code` | `text NOT NULL` | e.g., `A.6.1.2`, `GOVERN-1.1`, `Art.9`, `PMBOK-INT-01` |
| `dimension` | `text NOT NULL` | One of the 15 assessment dimensions |
| `category` | `text` | e.g., `Govern`, `Map`, `Measure`, `Manage`, `Clause 6` |
| `title` | `text NOT NULL` | Concise requirement/control name |
| `authoritative_ref` | `text NOT NULL` | Official clause/control reference (e.g., `ISO/IEC 42001:2023 A.6.1.2`, `NIST AI RMF GOVERN 1.1`) |
| `authoritative_text` | `text` | Nullable verbatim requirement text — populated strictly when `content_origin` is `"public_authoritative"` or tenant `"licensed_text"`; never populated with copyrighted ISO/IEC/PMI/ISACA text in system starters |
| `interpretation_summary` | `text NOT NULL` | Paraphrased control objective authored as internal interpretation |
| `assessment_questions` | `jsonb NOT NULL DEFAULT '[]'` | Structured evaluator prompts (explicitly treated as internal interpretation, not authoritative standard text) |
| `evidence_requirements` | `jsonb NOT NULL DEFAULT '[]'` | Expected evidence types, freshness window, citation count |
| `deterministic_rules` | `jsonb NOT NULL DEFAULT '[]'` | Tier A checks (`required_section`, `regex`, `json_schema`, `citation_min`, `formula_check`) |
| `mandatory` | `boolean NOT NULL DEFAULT false` | If `true`, `failed` triggers `blocked_mandatory_failure` |
| `severity` | `text NOT NULL DEFAULT 'medium'` | `"critical" \| "high" \| "medium" \| "low"` |
| `weight` | `numeric(6,4) NOT NULL DEFAULT 1.0` | Intra-dimension weighting |

Indexes: `unique (package_id, control_code)`, `index (package_id, dimension, mandatory)`.

### `standard_control_mapping`

Explicit cross-standard mapping enabling evidence observation reuse **without** compliance auto-inheritance.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `source_control_id` | `text NOT NULL FK -> standard_control.id ON DELETE CASCADE` | Origin control |
| `target_control_id` | `text NOT NULL FK -> standard_control.id ON DELETE CASCADE` | Mapped control |
| `relationship` | `text NOT NULL` | `"equivalent_intent" \| "partial_overlap" \| "supports" \| "stricter_than"` |
| `rationale` | `text` | Why the controls relate and what delta still requires checking |
| `created_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Timestamp |

Constraints: `CHECK (source_control_id <> target_control_id)`, `unique (source_control_id, target_control_id)`.

### `assessment_subject`

Input-agnostic envelope representing any internal or external item submitted for grading.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `workspace_id` | `text FK -> workspace.id ON DELETE SET NULL` | Optional workspace scope |
| `subject_kind` | `text NOT NULL` | `"workspace_artifact" \| "workspace_attachment" \| "external_document" \| "external_bundle" \| "process_record"` |
| `source_system` | `text NOT NULL` | e.g., `eve`, `upload`, `adpa`, `rpas`, `sharepoint`, `github`, `notion`, `confluence` |
| `internal_artifact_id` | `text FK -> workspace_artifact.id ON DELETE SET NULL` | Set when internal |
| `internal_version_id` | `text FK -> workspace_artifact_version.id ON DELETE SET NULL` | Exact version snapshot |
| `attachment_id` | `text FK -> workspace_attachment.id ON DELETE SET NULL` | Set for uploaded files |
| `external_id` | `text` | Stable ID in originating system (enables v1→v2 drift diff) |
| `external_url` | `text` | Validated strict `https://` URL |
| `external_version` | `text` | Source version/etag/commit SHA |
| `title` | `text NOT NULL` | Human-readable label |
| `content_hash` | `text NOT NULL` | Canonical SHA-256 of subject (or combined bundle manifest) |
| `bundle_manifest` | `jsonb` | List of constituent files `{ name, mimeType, contentHash, attachmentId? }` |
| `retention_policy` | `text NOT NULL DEFAULT 'standard'` | `"standard" \| "ephemeral_source"` (zero-retention purge after assessment) |
| `captured_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Snapshot capture time |

Indexes: `index (user_id, source_system, external_id)`, `index (user_id, content_hash)`.

### `assessment_run`

Strictly immutable point-in-time multidimensional evaluation record. Protected by a Postgres `BEFORE UPDATE` immutability trigger (matching Phase 0a `0009`) that rejects in-place modifications to recorded verdicts, dimension scores, hashes, and attestations.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `workspace_id` | `text FK -> workspace.id ON DELETE SET NULL` | Workspace scope |
| `subject_id` | `text NOT NULL FK -> assessment_subject.id ON DELETE CASCADE` | Exact hashed subject |
| `job_id` | `text FK -> workspace_job.id ON DELETE SET NULL` | Set when executed asynchronously |
| `previous_run_id` | `text FK -> assessment_run.id ON DELETE SET NULL` | Enables v1→v2 finding drift diff |
| `package_ids` | `jsonb NOT NULL` | Exact `standard_package` edition IDs assessed |
| `evidence_hashes` | `jsonb NOT NULL DEFAULT '[]'` | SHA-256 hashes of all external/Library evidence chunks inspected |
| `rubric_version` | `text NOT NULL DEFAULT '1.0'` | Locked rubric version |
| `overall_verdict` | `text NOT NULL` | `"meets_criteria" \| "conditional_remediation_required" \| "unassessable_evidence_gap" \| "blocked_mandatory_failure"` |
| `dimension_scores` | `jsonb NOT NULL` | Separate per-dimension results (`requirements`, `iso`, `nist`, `regulatory`, `industry`, `policy`, `maturity`, `evidence`, `completeness`, `consistency`, `traceability`, `risk`, `effectiveness`, `quality`, `confidence`) |
| `confidence_score` | `numeric(5,4) NOT NULL` | `0..1` deterministic confidence score |
| `confidence_label` | `text NOT NULL` | `"low" \| "moderate" \| "high"` |
| `maturity_level` | `integer` | `1..5` (nullable if not applicable) |
| `cost_usd_estimated` | `numeric(12,6) NOT NULL DEFAULT 0` | Reconciled per-model Tier A/B cost |
| `model_breakdown` | `jsonb` | Mixed-model LLM + embedding token/cost breakdown |
| `idempotency_key` | `text` | Prevents duplicate async assessments |
| `attestation` | `jsonb NOT NULL` | Mandatory non-certification notice + timestamp + evaluator versions |
| `created_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Immutable completion timestamp |

Indexes: `index (user_id, subject_id, created_at DESC)`, `index (user_id, overall_verdict, created_at DESC)`, partial unique `index (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL`.

### `assessment_run_status`

Companion mutable lifecycle table isolating staleness and supersession state from the immutable `assessment_run` record.

| Column | Type | Notes |
| --- | --- | --- |
| `run_id` | `text PK FK -> assessment_run.id ON DELETE CASCADE` | Target assessment run |
| `is_stale` | `boolean NOT NULL DEFAULT false` | Set when upstream evidence changes or a standard edition is superseded |
| `stale_reason` | `jsonb` | `{ reason: "evidence_changed" \| "standard_superseded", details }` |
| `superseded_by_run_id` | `text FK -> assessment_run.id ON DELETE SET NULL` | Later run that superseded this run |
| `updated_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Last lifecycle update timestamp |

### `assessment_finding`

Strictly immutable per-control verdict with exact evidence provenance and remediation guidance. Protected by a Postgres `BEFORE UPDATE` immutability trigger so automated Tier A/B outputs remain preserved intact.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `run_id` | `text NOT NULL FK -> assessment_run.id ON DELETE CASCADE` | Parent run |
| `package_id` | `text NOT NULL FK -> standard_package.id` | Assessed standard package |
| `control_id` | `text NOT NULL FK -> standard_control.id` | Assessed control |
| `verdict` | `text NOT NULL` | `"satisfied" \| "partial" \| "failed" \| "not_applicable" \| "unassessable"` |
| `evaluator_tier` | `text NOT NULL` | `"deterministic" \| "critic" \| "hybrid"` |
| `score` | `numeric(5,4)` | `0..1` coverage score (null for `not_applicable` / `unassessable`) |
| `maturity_level` | `integer` | Optional `1..5` control maturity |
| `applicability_rationale` | `text` | Required whenever `not_applicable` |
| `evidence_refs` | `jsonb NOT NULL DEFAULT '[]'` | `[{ chunkId?, artifactId?, pageOrRow?, excerpt, contentHash, reusedFromControlId? }]` |
| `gap_diagnosis` | `text` | Concise description of deficiency or missing evidence |
| `remediation` | `text` | Actionable steps to satisfy the control |
| `failure_bucket` | `text` | `"context_gap" \| "template_gap" \| "evidence_conflict" \| "execution_gap" \| "none"` |
| `created_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Immutable timestamp |

Indexes: `unique (run_id, control_id)`, `index (run_id, verdict, package_id)`.

### `assessment_finding_override`

Strictly append-only table recording human verdict or applicability overrides without mutating the underlying automated `assessment_finding`. Protected by a Postgres `BEFORE UPDATE` immutability trigger.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `finding_id` | `text NOT NULL FK -> assessment_finding.id ON DELETE CASCADE` | Original automated finding |
| `override_verdict` | `text NOT NULL` | `"satisfied" \| "partial" \| "failed" \| "not_applicable" \| "unassessable"` |
| `applicability_rationale` | `text NOT NULL` | Mandatory justification for the human override |
| `overridden_by` | `text NOT NULL` | Authenticated user ID |
| `audit_event_id` | `text` | Reference to `execution_audit_log` receipt |
| `created_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Append-only override timestamp |

Indexes: `index (finding_id, created_at DESC)`.

---

## 2. Starter versioned standard packages catalog

Seed global starter packages (`is_system = true`) with explicit `conformance_mode` and `content_origin`. Verbatim text from copyrighted standards (ISO/IEC, PMI, ISACA) is **never** bundled in system starters; those packages ship as `internal_interpretation` with official clause references and paraphrased objectives only.

| Slug | Standard & edition | Issuing authority | `conformance_mode` | `content_origin` | Primary focus |
| --- | --- | --- | --- | --- | --- |
| `iso-9001` | ISO 9001:2015 | ISO | `requirement_conformance` | `internal_interpretation` | Quality management system requirements |
| `iso-27001` | ISO/IEC 27001:2022 | ISO/IEC | `requirement_conformance` | `internal_interpretation` | Information security management system & Annex A controls |
| `iso-42001` | ISO/IEC 42001:2023 | ISO/IEC | `requirement_conformance` | `internal_interpretation` | AI management system requirements & controls |
| `iso-31000` | ISO 31000:2018 | ISO | `guidance_alignment` | `internal_interpretation` | Risk management principles & framework |
| `iso-21502` | ISO 21502:2020 | ISO | `guidance_alignment` | `internal_interpretation` | Project management guidance |
| `nist-csf-2` | NIST CSF 2.0 | NIST | `guidance_alignment` | `public_authoritative` | Govern, Identify, Protect, Detect, Respond, Recover |
| `nist-ai-rmf` | NIST AI RMF 1.0 | NIST | `guidance_alignment` | `public_authoritative` | Govern, Map, Measure, Manage |
| `nist-800-53` | NIST SP 800-53 Rev. 5 | NIST | `guidance_alignment` | `public_authoritative` | Security & privacy controls catalog |
| `cobit-2019` | COBIT 2019 | ISACA | `guidance_alignment` | `internal_interpretation` | Enterprise governance & management objectives |
| `pmbok-7` | PMBOK Guide 7th Ed. | PMI | `guidance_alignment` | `internal_interpretation` | Project performance domains & principles |
| `eu-ai-act` | EU AI Act (Reg. 2024/1689) | EU | `regulatory_readiness` | `public_authoritative` | Applicable AI risk classification, docs, oversight, logging |
| `gdpr` | GDPR (Reg. 2016/679) | EU | `regulatory_readiness` | `public_authoritative` | Lawfulness, minimization, DPIA, rights, security |

Users/tenants can clone any starter package, import licensed standard text (`content_origin = "licensed_text"` with `license_notice`), or author custom **Internal Organizational Policy** packages (`is_system = false`, scoped to `user_id`).

---

## 3. External document ingestion & zero-retention mode

External grading supports three entry channels through one `AssessmentSubject` normalizer:

1. **Direct UI upload (`/assessments`)**: drag-and-drop up to 50 MB PDF/DOCX/PPTX/XLSX/MD/JSON via existing private Vercel Blob presigned upload + `workspace_chunk` parsing. Supports multi-file **evidence bundles** (`external_bundle`) so Consistency and Traceability run across all submitted files.
2. **Read-only MCP pull**: point an assessment at SharePoint/OneDrive, GitHub, Notion, or Confluence using Phase 2's OAuth 2.1 / RFC 9728 MCP gateway. Source systems are never mutated.
3. **Headless platform API (ADPA, RPAS, CI/CD)**:
   - Accepts inline text/JSON, a Blob upload reference, or an external connector reference.
   - Sync fast-path for deterministic-only or small subjects; async `workspace_job` + optional signed webhook callback (`idempotency_key` deduplicated) for large multi-standard bundles.
   - **`retentionPolicy: "ephemeral_source"`**: computes `content_hash`, runs Tier A/B checks in memory/temp chunks, persists only the structured scorecard + redacted evidence excerpts + audit receipt, and immediately deletes the raw uploaded Blob object.

---

## 4. Shared platform APIs

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/standards` | `GET`, `POST` | List system + tenant standard packages; create custom organizational policy package |
| `/api/standards/[slug]` | `GET`, `PATCH` | Fetch package edition, controls, and cross-standard mappings; publish new edition (`superseded_by_id`) |
| `/api/assessments` | `GET`, `POST` | List assessments; submit internal artifact, uploaded file, MCP ref, or external ADPA/RPAS/CI payload (sync or async `workspace_job`) |
| `/api/assessments/[id]` | `GET`, `PATCH` | Fetch full multidimensional scorecard + findings + `v1 → v2` drift diff; human override of verdict/applicability (logged in `execution_audit_log`) |
| `/api/assessments/[id]/export` | `GET` | Export as JSON, OpenLineage JSON, or Markdown/DOCX remediation report with mandatory non-certification attestation |

---

## 5. Pure modules & UI surfaces

### Pure modules (relative `.ts` imports for `node --test`)
- `lib/assessment/types.ts` — 15 dimensions, 5-state verdicts, `conformance_mode`, `AssessmentSubject`, `AssessmentScorecard`, mandatory attestation builder.
- `lib/assessment/verdict-lattice.ts` — deterministic hard-gate verdict lattice + mathematical `computeAssessmentConfidence`.
- `lib/assessment/standards-mapping.ts` — cross-standard mapping resolver returning shared evidence observation keys **without** auto-inheriting compliance verdicts.
- `lib/assessment/validators.ts` — Tier A deterministic rule runner (`required_section`, `regex`, `json_schema`, `citation_min`, `sheet_formula_check`, `freshness_window`, `dispute_count`).
- `lib/assessment/drift.ts` — computes `v1 → v2` assessment finding diff (`improved`, `regressed`, `unchanged`, `newly_applicable`, `no_longer_applicable`).

### UI surfaces (two-level progressive disclosure)
- **`/assessments` page** (PPR `<Suspense fallback={null}>`):
  - **Level 1**: Submit external file/bundle or pick internal artifact → select one or more Standard Packages → compact multidimensional scorecard table (per-standard bars labeled by `conformance_mode`, maturity level, confidence badge, hard-gate verdict).
  - **Level 2**: Expandable per-control findings drawer (evidence excerpts, `reusedFromControlId` tag, remediation steps, human override with rationale, `v1 → v2` drift comparison, export OpenLineage / remediation report).
- **`CanvasHost` & `/library`**: compact Level-1 **Scorecard pill** (e.g., `Conditional · Maturity 3/5 · 84% Evidence`) opening the Level-2 Scorecard drawer directly alongside the artifact.

---

## 6. Exit criteria & verification gate

### Technical gate
- Migration `0014_standards_and_assessments.sql` applied cleanly on Neon with unique/check constraints verified (`source_control_id <> target_control_id`, duplicate `(run_id, control_id)` rejected, duplicate `idempotency_key` rejected) and `BEFORE UPDATE` immutability triggers verified on `assessment_run`, `assessment_finding`, and `assessment_finding_override`.
- Unit tests pass: `lib/__tests__/assessment-engine.test.ts` (all 5 control states, mandatory-first verdict precedence including mandatory `unassessable` beating optional `partial` and vacuous 0-applicable-controls returning `unassessable_evidence_gap`, hard-gate override when 95% quality meets 1 failed mandatory control, confidence formula, `v1 → v2` finding drift) and `lib/__tests__/standards-mapping.test.ts` (evidence observation reused across ISO 42001 / NIST AI RMF / ISO 27001 / EU AI Act with **zero** automatic compliance inheritance).
- End-to-end external grading verified: submit external PDF/bundle via `/api/assessments` → evaluate against 3+ standards → confirm `ephemeral_source` deletes raw Blob object while preserving findings + SHA-256 hash + audit receipt.
- `next typegen && tsgo --noEmit`, `eve build`, and `pnpm build` pass with zero errors.

### Trust & recovery criteria
- Every exported scorecard displays the mandatory non-certification attestation footer and labels guidance frameworks as *alignment/coverage*, never *certified compliant*.
- Human applicability overrides require a rationale and append a tamper-evident receipt to `execution_audit_log`.
- Interrupted async assessments resume via `workspace_job` checkpoints without duplicating `assessment_run` records.

### User-outcome criteria
- Measure **time to assess a multi-standard document**, **% of findings verified with direct evidence excerpts**, and **false-positive override rate** across representative ADPA/RPAS and internal `eve` deliverables.
