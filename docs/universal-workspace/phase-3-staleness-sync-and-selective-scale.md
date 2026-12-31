# Phase 3 — Staleness, sync & selective scale

> **Migration required:** `lib/db/migrations/0013_sync_watermarks_and_evals.sql` (manual idempotent SQL + append to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** Phases 0b, 1 & 2 ([foundation](./phase-0-foundation-and-governance.md), [composer/UX](./phase-1-composer-artifacts-and-ux-shell.md), [durability/connectors](./phase-2-durability-and-external-connectors.md)).

## Objective

Turn connected artifacts into a **compounding, self-checking workspace** — propagating upstream staleness safely, keeping narrowly scoped bidirectional task sync loop-free, and scaling out to parallel subagents strictly where evaluations prove net value over single-agent baselines.

---

## 3A. Staleness propagation, disputed-fact resolution & OpenLineage export

- **Upstream change detection**: whenever a new version of an attachment, `document`, `sheet`, or `browser` capture commits (updating `content_hash`), traverse its downstream subgraph in `artifact_lineage_edge` using `WITH RECURSIVE` + `CYCLE` safety (capped at depth 32).
- **Deterministic staleness flag (immutable versions, mutable head)**: recompute each downstream artifact's expected `inputs_hash` (using the Phase 0 TS/SQL parity helper) against the current latest `content_hash` of its upstream artifacts. Whenever it diverges from the downstream latest version's frozen `inputs_hash`, update **only** the artifact head (`workspace_artifact.is_stale = true` and `workspace_artifact.stale_reason` JSONB with changed upstream artifact IDs, old/new version numbers, and `turn_id` / actor). Never mutate historical `workspace_artifact_version` rows — past versions remain accurate snapshots of their exact `source_version_id` dependencies.
- **No silent overwrites**: never auto-regenerate or overwrite downstream slides, memos, or reports. Render compact Level-1 **Stale** badges in `CanvasHost` tabs, `/library`, and the lineage drawer with one-click **Review delta** or **Regenerate draft (new version)**.
- **Disputed facts**: when a new source contradicts an existing artifact or memory item, record a `disputes` edge in `artifact_lineage_edge` and surface both alternates for explicit human resolution with a logged decision receipt.
- **OpenLineage export**: emit OpenLineage-shaped JSON events (`job`, `run`, `inputs`, `outputs`, `facets`) on every artifact version created by a workflow or agent so external governance tooling can ingest `eve`'s lineage graph without vendor lock-in.

---

## 3B. Narrowly scoped bidirectional sync (Kanban ↔ Linear / GitHub Issues)

Keep documents, slides, and sheets on one-way publish/export (Phase 2). Restrict bidirectional sync strictly to structured task/issue entities (e.g., `board` cards ↔ Linear or GitHub Issues) under four mandatory invariants:

1. **Ingestion-layer echo filtering**: reject self-originated events using actor metadata, correlation IDs, event-ID deduplication, and canonical payload hashes so updates never trigger "vampire record" infinite loops.
2. **Watermark-based scheduled delta reconciliation**: run a durable Phase 2 schedule pulling changes since the last persisted cursor (`sync_watermark`) as a safety net against missed webhooks.
3. **Deterministic idempotency keys**: derive upsert keys from `(connection_id, external_entity_id, source_version)` so retries never duplicate cards or issues.
4. **Explicit field-level ownership rules**: declare authoritative ownership per field (e.g., Linear owns `status` & `assignee`, `eve` owns `synthesis_notes` & `linked_artifact_ids`) and route conflicting concurrent edits to human review.

### Schema (`0013_sync_watermarks_and_evals.sql`)

- `sync_subscription` — `id`, `user_id`, `workspace_id`, `artifact_id` (`board`), `external_system` (`"linear" | "github"`), `external_scope`, `field_ownership` JSONB, `enabled`, `created_at`, `updated_at`.
- `sync_watermark` — `subscription_id PK FK`, `cursor_token`, `last_synced_at`, `last_status`, `last_error`.
- `sync_event_dedupe` — `event_id PK`, `subscription_id FK`, `payload_hash`, `correlation_id`, `origin` (`"local" | "external"`), `processed_at` (with TTL/cleanup job).
- `agent_eval_run` — `id`, `user_id`, `workspace_id`, `suite_name`, `topology` (`"single" | "parallel_subagents"`), `model_breakdown` JSONB, `quality_score`, `total_cost_usd`, `duration_ms`, `created_at`.

---

## 3C. Tool Search discipline & selective context-boundary subagents

### Lean tool discovery

- `eve@1.30.0` already defers external connection tools behind `eve__search` and `eve__tool`.
- Keep local workspace/canvas tool definitions compact once total active schemas exceed **15–20 tools** — split or defer specialized schemas so upfront prompt tokens stay lean and tool-selection accuracy stays high.

### Single-agent vs. multi-agent discipline

Do **not** default to multi-agent swarms (which typically consume 3–10× more tokens than single-agent runs due to duplicated context and handoff summaries). Apply three guardrails, building on `agent/subagents/pmbok-specialist/`:

1. **Deterministic workflows or single-agent loops** for sequential or tightly coupled tasks where Step B depends on Step A.
2. **Decompose only along context boundaries, never work type**: parallel subagents investigating independent sources justify their token multiplier; splitting "writer", "tester", and "reviewer" over shared state creates lossy handoffs.
3. **Eval-gated graduation**: introduce a new nested subagent only when `#evals/*` benchmarks recorded in `agent_eval_run` show it beats the single-agent baseline **net of token/cost multiplier** (reconciled per model against gateway billing).

Candidate context-boundary specialists (only add once triggered by evals and real usage):

| Subagent | Boundary trigger | Output contract |
| --- | --- | --- |
| `research-analyst` | Breadth-first multi-source web + workspace research over independent sources | Structured evidence brief with validated `https://` citations (`cited_by` edges) |
| `verification-auditor` | Independent requirement-vs-artifact check requiring isolated context | Findings list (`severity`, `evidence`, `remediation`) linked via `disputes` / `derived_from` |

---

## Exit criteria & verification gate

- Editing an upstream `sheet` version automatically marks the dependent `slides` artifact head (`workspace_artifact.is_stale = true`) with `stale_reason` populated — **without** auto-overwriting the deck and **without** mutating any historical `workspace_artifact_version` row.
- Conflict simulation creates a `disputes` edge and preserves both alternates until resolved by a human decision receipt.
- **1,000 simulated bidirectional sync mutations** (including retries and concurrent edits) produce **zero echo loops** and zero duplicate entities.
- **Missed-webhook recovery test**: drop synthetic external webhook deliveries and confirm the scheduled watermark-based `sync_watermark` delta sync catches and reconciles every missed update with zero duplicates.
- **Concurrent conflict-resolution test**: apply competing simultaneous edits to the same card/issue and confirm declared `field_ownership` rules determine winners automatically while ambiguous conflicts route to human resolution.
- Multi-agent research eval suite in `#evals/*` demonstrates net quality improvement over the single-agent baseline (benchmarked against **Phase 1's baseline per-model LLM & embedding telemetry**) with gateway-reconciled cost telemetry **and** user-outcome quality metrics (**first-pass success rate without user correction**, **% manual intervention**) logged in `agent_eval_run`.
- Unit tests pass: `lib/__tests__/staleness-propagation.test.ts`, `lib/__tests__/sync-echo-filter.test.ts`.
