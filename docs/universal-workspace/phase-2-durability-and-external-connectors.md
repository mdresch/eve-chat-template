# Phase 2 — Durability & external connectors

> **Migration required:** `lib/db/migrations/0012_workspace_jobs_and_schedules.sql` (manual idempotent SQL + append to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** [Phase 0b — Sandbox security & audit governance](./phase-0-foundation-and-governance.md) and [Phase 1 — Composer, artifacts & UX shell](./phase-1-composer-artifacts-and-ux-shell.md).
>
> **Before coding:** Read `node_modules/eve/docs/schedules.mdx` and `node_modules/eve/docs/dynamic-schedules.mdx` per `AGENTS.md`.

## Objective

Operationalize durable `eve@1.30.0` background workflows, predictable multi-model cost telemetry, and a governed OAuth 2.1 / RFC 9728 MCP gateway wrapping `@vercel/connect` and external enterprise servers — read-first, approval-gated on irreversible writes, and one-way publish/export by default.

---

## 2A. `eve@1.30.0` background jobs, schedules & cost telemetry

### Database schema (`0012_workspace_jobs_and_schedules.sql`)

#### `workspace_job`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `workspace_id` | `text FK -> workspace.id ON DELETE SET NULL` | Associated workspace |
| `chat_id` | `text FK -> chat.id ON DELETE SET NULL` | Originating chat |
| `eve_session_id` | `text` | Underlying `eve` durable session ID |
| `workflow_run_id` | `text` | Checkpointed workflow run ID |
| `kind` | `text NOT NULL` | `"agent_run" \| "schedule" \| "pipeline" \| "sandbox_task" \| "publish"` |
| `title` | `text NOT NULL` | Human-readable label |
| `status` | `text NOT NULL` | `"queued" \| "running" \| "waiting_approval" \| "succeeded" \| "failed" \| "cancelled"` |
| `run_contract` | `jsonb NOT NULL` | `{ workspaceScope, allowedConnections, isolationClass, maxTokens, maxCostUsd, maxIterations, approvalGates }` |
| `progress_current` / `progress_total` | `integer` | Completed / total steps |
| `failure_class` | `text` | `"transient_retry" \| "permanent_non_retriable"` |
| `idempotency_key` | `text` | Tracks safe retries on external side effects |
| `cost_usd_estimated` | `numeric(12,6)` | Accumulated per-model estimate |
| `token_usage` | `jsonb` | Breakdown by model ID (`promptTokens`, `completionTokens`, `reasoningTokens`) |
| `pending_approval` | `jsonb` | Compact target action, sanitized args, diff preview |
| `output_artifact_ids` | `jsonb NOT NULL DEFAULT '[]'` | Produced `workspace_artifact` IDs |
| `credential_revoked` | `text` | `"requested" \| "confirmed" \| "failed" \| "unknown"` (on cancel/finish) |
| `sandbox_deleted` | `text` | Same containment enum |
| `cron_expression` | `text` | Set when `kind = "schedule"` |
| `next_run_at` / `last_run_at` | `timestamp` | Schedule timestamps |
| `created_at` / `updated_at` | `timestamp NOT NULL DEFAULT now()` | Timestamps |

Indexes: `index (user_id, status, updated_at DESC)`, `index (workspace_id, updated_at DESC)`.

### Pre-run contract & decoupled Jobs UI (`components/workspace/jobs-drawer.tsx`, `/jobs`)

Keep the durable execution engine decoupled from its authoring and monitoring UI.

- **Pre-run contract**: before any background or scheduled run begins, require explicit workspace scope, allowed MCP/sandbox capabilities, token/cost caps, iteration limits, and approval gates.
- **Exception-first two-level progressive disclosure**:
  - **Shared system state vocabulary**: reuse Phase 1's `SystemActivityState` (`thinking`, `retrieving_evidence`, `executing_tool`, `waiting_approval`, `processing_attachment`, `saving_artifact`, `recovering_error`, `finished`) across job cards, approval panels, and toast notifications so run state feels continuous with chat and `CanvasHost`.
  - **Level 1**: outcome status chip, conceptual milestone breadcrumbs, live cost/token meter, transient retry (auto-backoff) vs. permanent `NonRetriableError` badge, idempotency-key indicator, and compact **HITL approval cards** (target action, sanitized arguments, diff preview, approve/deny/edit controls — reviewers never dig through raw logs).
  - **Level 2**: one click away — full step trace, retry history, and raw tamper-evident `execution_audit_log` receipts.
- **One-click cancellation**: explicitly tracks containment state (`credential_revoked` and `sandbox_deleted`: `requested → confirmed | failed | unknown`) so no dangling tokens or VMs remain.
- **Schedule editor**: create, pause, resume, run-now, and delete recurring `eve` schedules (`agent/tools/job_{list,create_schedule}.ts`).

### Context budgeting, caching & per-model cost telemetry

Building on **Phase 1's baseline per-model LLM & embedding telemetry**, enforce hard spend controls for autonomous/scheduled runs:

1. **Deterministic prompt caching & single-flight deduplication** for shared system prompts, workspace `instructions_md`, and tool schemas to eliminate duplicate concurrent upstream calls.
2. **Model-tier routing**: route classification, extraction, and summarization to fast/low-cost tiers instead of frontier models (`default_model_policy` per workspace), bounded by `run_contract.maxTokens` / `maxCostUsd`.
3. **Gateway billing reconciliation**: reconcile accumulated per-model `token_usage` (`reasoningTokens`, `promptTokens`, `completionTokens`, embeddings) against provider or gateway billing — never applying a single last-model rate across mixed-model runs.
4. **Optional external RFC 3161 TSA anchor upgrade**: optionally extend Phase 0b's `audit_chain_anchor` checkpoints with external RFC 3161 trusted timestamping receipts for independent immutability claims.

---

## 2B. Central MCP gateway (OAuth 2.1 / RFC 9728) & publish-first connectors

Wrap existing `@vercel/connect` integrations (`linear`, `notion`, `sentry`, `atlassian`, `shortcut`) and future official remote MCP servers (Azure, Azure DevOps, Microsoft 365, GitHub, SQL/Fabric) behind a **single governed MCP gateway**.

### Gateway enforcement invariants

- **Private allow-list & scoping**: enforce server allow-lists, per-user/workspace connection bindings (`workspace.allowed_connections`), and centralized audit logging inside `execution_audit_log`.
- **OAuth 2.1 resource-server semantics** for all HTTP-based remote MCP servers:
  - Validate token audience using **RFC 9728 Protected Resource Metadata**.
  - Prohibit raw token passthrough to downstream APIs.
  - Prefer **pre-registered clients** or **Client ID Metadata Documents** (avoiding deprecated Dynamic Client Registration per the July 28, 2026 MCP specification).
- **Read-first default**: prefer read-only endpoints (e.g., Linear `/mcp/readonly`) by default; require HITL approval cards (`ask_question` / `workspace_job` approval gate) for irreversible writes.
- **One-way publish/export by default**: push approved snapshots of `document`, `sheet`, and `slides` to SharePoint/OneDrive, GitHub PRs, Notion pages, or Linear/Shortcut issues rather than running continuous two-way state mirroring. Every publish records a `published_to` edge in `artifact_lineage_edge` and emits an OpenLineage event.

---

## Exit criteria & verification gate

### Technical gate
- Simulated mid-run crash resumes from the last checkpointed step without re-billing completed LLM calls.
- **Interrupted external-write idempotency test**: simulate a crash mid-publish (e.g., creating a GitHub PR or Notion page) and confirm resume reuses the deterministic `idempotency_key` and creates **zero duplicate external records**.
- Denied MCP tool calls are blocked before downstream invocation and recorded with `verdict: "deny"` in `execution_audit_log`.
- HITL approval gates block irreversible external writes until explicitly approved; editing/denying binds cleanly to `action_digest`.
- One-click job cancellation transitions and confirms `credential_revoked` and `sandbox_deleted` from `requested → confirmed` (and emits an alert whenever either lands in `failed` or `unknown`).
- Jobs drawer, approval cards, and toast notifications render Phase 1's shared `SystemActivityState` vocabulary consistently.
- Unit tests pass: `lib/__tests__/workspace-jobs.test.ts`, `lib/__tests__/mcp-gateway-policy.test.ts`, `lib/__tests__/cost-reconciliation.test.ts`.

### Trust, recovery & user-outcome criteria
- Interrupted durable runs recover without losing confirmed changes.
- UI clearly distinguishes **attempted** actions from **completed** actions across retries and external tool calls.
- Deterministic idempotency keys prevent duplicate external side effects under simulated network retries.
- Approval cards preview exact consequences (target, sanitized args, and diff) before consequential writes execute.
- When automation fails, users retain immediate control to edit, retry, pause, cancel, or complete the action manually.
- Track **interruption recovery time**, **% of runs requiring manual intervention**, and **first-pass success rate without user correction** on representative scheduled/background workflows.
