# Phase 4C — Improvement engine & continuous assurance

> **Migration required:** `lib/db/migrations/0016_improvement_proposals_and_assurance.sql` (manual idempotent SQL + append idx `16` to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** [Phase 4A](./phase-4a-standards-registry-and-assessment-engine.md) and [Phase 4B](./phase-4b-template-agents-and-closed-loop-validation.md).

## Objective

Close the compounding learning loop with an independent **Improvement Engine** that diagnoses recurring deficiencies across both internal Template Agent runs and external ADPA/RPAS/document assessments — proposing controlled, human-approved improvements to artifacts, templates, workspace context, and scoring rubrics — and keeps assessments continuously current as evidence or standard editions evolve.

---

## 1. Database schema (`0016_improvement_proposals_and_assurance.sql`)

### `assessment_human_signal`

Captures real human feedback against automated assessment results to detect **rubric calibration drift**.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `assessment_run_id` | `text NOT NULL FK -> assessment_run.id ON DELETE CASCADE` | Assessed run |
| `template_agent_run_id` | `text FK -> template_agent_run.id ON DELETE SET NULL` | Set for template-generated artifacts |
| `signal_type` | `text NOT NULL` | `"human_edit_distance" \| "finding_override" \| "citation_feedback" \| "publish_outcome"` |
| `edit_distance_ratio` | `numeric(5,4)` | Computed via `computeDocumentSemanticDiff` / `computeSheetSemanticDiff` (`0..1`) |
| `override_count` | `integer NOT NULL DEFAULT 0` | Number of automated verdicts overridden by human |
| `citation_issue_count` | `integer NOT NULL DEFAULT 0` | Count of `wrong_source` / `weak_source` / `missing_source` flags |
| `details` | `jsonb NOT NULL DEFAULT '{}'` | Compact diff summary, changed block counts, override reasons |
| `created_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Timestamp |

Indexes: `index (user_id, assessment_run_id)`, `index (template_agent_run_id, signal_type)`.

### `improvement_proposal`

Controlled, auditable change proposal — never auto-applied without explicit human approval.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `workspace_id` | `text FK -> workspace.id ON DELETE SET NULL` | Target workspace (when context enrichment) |
| `template_id` | `text FK -> chat_template.id ON DELETE SET NULL` | Target template (when template improvement) |
| `package_id` | `text FK -> standard_package.id ON DELETE SET NULL` | Target policy/rubric (when calibration) |
| `target_kind` | `text NOT NULL` | `"workspace_memory" \| "template_version" \| "rubric_calibration" \| "evidence_request"` |
| `failure_bucket` | `text NOT NULL` | `"context_gap" \| "template_gap" \| "evidence_conflict" \| "execution_gap" \| "rubric_drift"` |
| `title` | `text NOT NULL` | Concise proposal headline |
| `rationale` | `text NOT NULL` | Root-cause synthesis citing exact recurring finding codes |
| `evidence_run_ids` | `jsonb NOT NULL` | Supporting `assessment_run` / `template_agent_run` IDs |
| `proposed_payload` | `jsonb NOT NULL` | Memory entry, draft template body/spec diff, rubric threshold delta, or requested doc list |
| `status` | `text NOT NULL DEFAULT 'pending'` | `"pending" \| "approved" \| "rejected" \| "promoted_experiment" \| "graduated"` |
| `decided_by` | `text` | Human user ID |
| `decided_at` | `timestamp with time zone` | Decision timestamp |
| `created_at` / `updated_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Timestamps |

Indexes: `index (user_id, status, target_kind, created_at DESC)`, `index (template_id, status)`.

---

## 2. Five-bucket root-cause attribution model

The Improvement Engine aggregates findings across **both** internal `template_agent_run` executions and external `assessment_run` submissions:

| Root-cause bucket | Detection signal | Proposed action (`improvement_proposal`) | Target destination |
| --- | --- | --- | --- |
| **`context_gap`** | Clear template instructions, but controls fail/unassessable because facts, glossary entries, or policies are missing from context | Propose `semantic` or `procedural` memory item, or request pinning a missing Library artifact | `workspace_memory_item` / pinned Library docs |
| **`template_gap`** | Context contained required evidence, yet ≥N runs omitted or mis-structured the same control/section | Draft a new `chat_template_version` (`status: "draft"`) with semantic diff adding missing section, constraint, or tool call | `chat_template_version` → A/B experiment |
| **`evidence_conflict`** | Two upstream sources or artifacts assert incompatible values/claims | Record a `disputes` edge in `artifact_lineage_edge` preserving both alternates | Human resolution via Phase 3 dispute dialog |
| **`execution_gap`** | Transient timeouts, wrong model tier, or repeated tool schema errors | Adjust `default_model_policy` / `run_contract` budget or defer noisy tool schema | Workspace model policy / `JobRunContract` |
| **`rubric_drift`** | Automated assessment scored high (e.g., `≥ 0.85`), yet human rewrote `> 30%` of the artifact or overrode ≥2 verdicts | Propose tightening rubric criteria, deterministic validator rules, or maturity descriptors | `standard_package` / `chat_template_version.rubric` |

---

## 3. Governed template evolution (A/B graduation)

No proposal may silently overwrite `chat_template.activeVersionId`:

1. **Aggregate evidence**: require configurable minimum recurrence (default `≥ 3` runs or `≥ 2` critical failures) before generating a proposal.
2. **Human approval gate**: reviewer inspects supporting `evidence_run_ids`, exact proposed diff, and expected cost impact — clicks **Approve → Create draft**.
3. **Controlled A/B experiment**: promote the approved draft to `chat_template.experimentVersionId` (e.g., `experimentTrafficPct = 20`), reusing Phase 1–3 experiment routing.
4. **Net-value graduation**: compare `active` vs. `experiment` across `template_agent_run` scores, human edit-distance ratio, compliance pass rate, and per-model cost inside `agent_eval_run` (`lib/evals/benchmark.ts`). Graduate to `activeVersionId` only when outcomes improve net of cost multiplier.
5. **Tamper-evident receipt**: log every approve, reject, experiment start, and graduation event to `execution_audit_log`.

---

## 4. Continuous assurance & portfolio view

- **Evidence & standard staleness propagation**:
  - When an upstream `workspace_artifact` or `workspace_attachment` updates, mark dependent `assessment_run_status.is_stale = true` with `stale_reason: { reason: "evidence_changed" }` (preserving historical `assessment_run` and `assessment_finding` rows strictly immutably).
  - When a `standard_package` edition sets `superseded_by_id`, mark `assessment_run_status.is_stale = true` for runs bound to the old edition with `stale_reason: { reason: "standard_superseded" }`.
- **Scheduled reassessment**: register recurring Phase 2 `workspace_job` schedules (e.g., weekly reassessment of critical policies or stale external bundles) obeying `run_contract` spend caps.
- **Portfolio Assurance Dashboard** (new **Assurance & Proposals** tab inside `/assessments` and `/templates`):
  - **Cross-standard matrix**: internal `eve` deliverables + external ADPA/RPAS/SharePoint subjects × applicable standards, showing `conformance_mode`-scoped coverage, maturity level, stale indicator, and hard-gate verdict.
  - **Proposals queue**: filter by `failure_bucket` / `status`, inspect supporting runs, and execute one-click **Approve to memory**, **Create draft version**, **Promote to A/B experiment**, **Graduate winner**, or **Reject**.

---

## 5. Exit criteria & verification gate

### Technical gate
- Migration `0016_improvement_proposals_and_assurance.sql` applied cleanly on Neon.
- Unit tests pass: `lib/__tests__/improvement-engine.test.ts` verifying:
  - 5-bucket attribution routes recurring failures accurately across `context_gap`, `template_gap`, `evidence_conflict`, `execution_gap`, and `rubric_drift`.
  - Rubric drift fires when high automated score co-occurs with high human edit-distance ratio (`computeDocumentSemanticDiff`).
  - Zero unapproved proposals mutate `activeVersionId` or `workspace_memory_item`.
  - Updating a standard's `superseded_by_id` marks bound `assessment_run_status` rows `is_stale = true` without mutating immutable `assessment_run` or `assessment_finding` rows.
- `next typegen && tsgo --noEmit`, `eve build`, and `pnpm build` pass with zero errors.

### Trust & recovery criteria
- Every promoted template draft, memory addition, and rubric calibration links back to exact `evidence_run_ids` and records a hash-chained `execution_audit_log` receipt.
- Rollback restores prior `activeVersionId` in one click.

### User-outcome criteria
- Track **quarter-over-quarter `meets_criteria` first-pass rate**, **average human edit-distance reduction**, **recurrence rate of closed `template_gap` findings**, and **mean time from standard supersession to reassessment**.
