# Phase 4B — Template agents & closed-loop validation

> **Migration required:** `lib/db/migrations/0015_template_agents_and_runs.sql` (manual idempotent SQL + append idx `15` to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** [Phase 4A — Standards registry & assessment engine](./phase-4a-standards-registry-and-assessment-engine.md).

## Objective

Upgrade `eve`'s versioned `chat_template` records into **Template Agents** that declare context contracts, applicable standard packages, target deliverable schemas, and bounded self-correction budgets — executing a strict 10-step closed loop backed by the independent **Standards & Assessment Engine** from Phase 4A.

---

## 1. Database schema (`0015_template_agents_and_runs.sql`)

### Extend `chat_template_version`

Add three nullable JSONB columns (preserving 100% backwards compatibility with existing prompt-only templates):

| Column | Type | Notes |
| --- | --- | --- |
| `agent_spec` | `jsonb` | `{ mode: "prompt" \| "template_agent", targetArtifactKind, contextContract, executionSpec, outputContract, applicableStandardIds[], targetMaturityLevel?, maxRefinementLoops, passPolicy }` |
| `rubric` | `jsonb` | `{ rubricVersion, criteria[], qualityThreshold, evidenceThreshold, completenessThreshold }` |
| `assessment_config` | `jsonb` | `{ requireIsolatedCritic, criticModelTier, blockOnMandatoryFailure, autoRunOnGenerate }` |

### `template_agent_run`

Tracks each closed-loop execution of a Template Agent across initial draft, assessment, bounded refinement iterations, and reassessment.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `workspace_id` | `text FK -> workspace.id ON DELETE SET NULL` | Workspace scope |
| `template_id` | `text NOT NULL FK -> chat_template.id ON DELETE CASCADE` | Template identity |
| `template_version_id` | `text NOT NULL FK -> chat_template_version.id` | Exact version executed |
| `variant` | `text NOT NULL` | `"active" \| "experiment"` |
| `job_id` | `text FK -> workspace_job.id ON DELETE SET NULL` | Durable run record (Phase 2) |
| `context_readiness` | `jsonb NOT NULL` | `{ score, status: "ready" \| "gaps_detected" \| "blocked", missingInputs[], staleInputs[], contradictions[] }` |
| `artifact_id` | `text FK -> workspace_artifact.id ON DELETE SET NULL` | Produced deliverable |
| `initial_version_id` | `text` | `v1` draft version ID |
| `final_version_id` | `text` | Final version ID after bounded refinement (`vN+1`) |
| `initial_assessment_id` | `text FK -> assessment_run.id ON DELETE SET NULL` | Initial independent assessment |
| `final_assessment_id` | `text FK -> assessment_run.id ON DELETE SET NULL` | Verified reassessment |
| `refinement_iterations` | `integer NOT NULL DEFAULT 0` | Bounded by `maxRefinementLoops` (default `1`, max `2`) |
| `stop_reason` | `text` | `"passed" \| "max_loops_reached" \| "budget_cap_reached" \| "awaiting_human_input" \| "failed"` |
| `total_cost_usd` | `numeric(12,6) NOT NULL DEFAULT 0` | Reconciled per-model generation + critic cost |
| `created_at` / `updated_at` | `timestamp with time zone NOT NULL DEFAULT now()` | Timestamps |

Indexes: `index (user_id, template_id, created_at DESC)`, `index (template_version_id, variant)`.

---

## 2. The 10-step closed-loop execution pipeline

Executed via `agent/tools/run_template.ts` (interactive) or a durable Phase 2 `workspace_job` (background/scheduled):

1. **Select template**: resolve `activeVersionId` or `experimentVersionId` via existing `selectTemplateVersionForRun` (`lib/templates/execution.ts`).
2. **Identify applicable standards**: load pinned `applicableStandardIds[]` (exact package editions) plus any workspace-mandatory organizational policy packages.
3. **Inject context**: assemble `instructions_md`, workspace memory (`semantic`, `procedural`), scoped Library files, attached `workspace_chunk` passages, and read-only MCP facts (via Phase 2 gateway).
4. **Assess context readiness**: run pre-flight completeness/freshness check before drafting:
   - Missing required inputs → mark `gaps_detected` and pause via `ask_question` / HITL approval card (or proceed only with explicit user flag, marking ungrounded criteria `unassessable`).
   - Contradictory upstream sources → surface existing `disputes` edges before generating.
5. **Generate the deliverable**: produce a versioned canvas artifact (`document | sheet | slides | board`) recording full provenance (`source_chat_id`, `source_turn_id`, `inputs_hash`, `cited_by` lineage edges).
6. **Validate independently**: call the shared **Standards & Assessment Engine** (Phase 4A) — Tier A deterministic checks (`$0`) followed by isolated `verification-auditor` Tier B critic (fresh context: **no** writer chain-of-thought).
7. **Score separately**: record separate verdicts per standard, maturity (`1–5`), evidence sufficiency, completeness, consistency, traceability, deliverable quality, and assessment confidence.
8. **Diagnose gaps**: classify each non-`satisfied` finding into `context_gap | template_gap | evidence_conflict | execution_gap` with concrete remediation guidance.
9. **Improve (budget-bounded, never silent overwrite)**:
   - If `overall_verdict !== "meets_criteria"`, `refinement_iterations < maxRefinementLoops`, and remaining `run_contract.maxCostUsd` / `maxTokens` allows: pass **only the structured findings + source evidence** back to the generator to draft a **new version `v(N+1)`** (historical `vN` stays completely immutable).
   - If remediation hits `evidence_conflict` or `missing_input`, halt refinement (`stop_reason: "awaiting_human_input"`) rather than hallucinating fixes.
10. **Reassess**: run a fresh independent Phase 4A assessment against `v(N+1)`, compute `v1 → v2` finding drift (`lib/assessment/drift.ts`), and persist `initial_assessment_id` vs. `final_assessment_id` on `template_agent_run`.

---

## 3. UI & developer integration

- **`/templates` Studio**:
  - Add an **Agent Spec & Standards** tab alongside the existing template body/parameters/preview editor:
    - Mode toggle (`Prompt template` vs. `Template agent`)
    - Target canvas kind (`document | sheet | slides | board`)
    - Multi-select applicable Standard Packages (pinned edition)
    - Target maturity level (`1–5`), pass thresholds, `maxRefinementLoops` (`0–2`), and `run_contract` budget caps (`maxCostUsd`, `maxTokens`)
    - Context contract editor (required memory keys, Library folder globs, required attachment MIME types)
- **`CanvasHost` integration**:
  - Show `Scorecard pill` (Level 1) + **v1 → v2 Remediation Delta** button comparing the initial draft vs. remediated version inside the existing `ArtifactSemanticDiffDialog` (`lib/canvas/semantic-diff.ts`).
  - One-click **Re-run assessment** button after manual human edits.
- **API & tool updates**:
  - Extend `agent/tools/run_template.ts` to return `agentSpec`, `applicableStandardIds`, and pre-flight `contextReadiness`.
  - Add `POST /api/templates/[id]/run-agent` returning synchronous status or creating a durable `workspace_job` for multi-standard runs.

---

## 4. Exit criteria & verification gate

### Technical gate
- Migration `0015_template_agents_and_runs.sql` applied cleanly on Neon; existing prompt-only templates keep rendering with zero regression.
- Unit tests pass: `lib/__tests__/template-agent-loop.test.ts` verifying:
  - Pre-flight context readiness flags missing required inputs before generation.
  - Writer context is isolated from critic context (no chain-of-thought leakage).
  - Refinement stops strictly at `maxRefinementLoops` or `maxCostUsd` budget cap.
  - Initial `v1` artifact version remains immutable when `v2` remediation draft is written.
  - Reassessment computes exact `v1 → v2` finding drift.
- `next typegen && tsgo --noEmit`, `eve build`, and `pnpm build` pass with zero errors.

### Trust & recovery criteria
- When a mandatory gate remains failed after refinement, the run explicitly displays `blocked_mandatory_failure` and preserves user control — never silently downgrading requirements or hiding failed controls behind deliverable quality.
- Every refinement loop logs separate generation and critic costs via `reconcilePerModelUsage`.

### User-outcome criteria
- Measure **initial-to-final verdict improvement rate**, **first-pass `meets_criteria` rate without refinement**, **average refinement cost multiplier**, and **time to remediate a failing artifact** per template version.
