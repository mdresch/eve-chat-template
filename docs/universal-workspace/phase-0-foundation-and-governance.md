# Phase 0 — Foundation & governance (split into 0a & 0b)

> **Migrations required (manual idempotent SQL + append to `lib/db/migrations/meta/_journal.json`):**
> - **Phase 0a (unblocks Phase 1 UI/Composer/RAG immediately on merge):**
>   - `lib/db/migrations/0008_universal_workspaces.sql`
>   - `lib/db/migrations/0009_artifact_lineage_and_provenance.sql`
> - **Phase 0b (gates Phase 2 durable runs, connectors & untrusted sandbox execution):**
>   - `lib/db/migrations/0010_execution_audit_log.sql`
>
> **Depends on:** None. Splitting Phase 0 into **0a (Data & lineage)** and **0b (Sandbox & audit governance)** prevents a long zero-UI stretch while preserving every security boundary before Phase 2.

## Objective

Lock in the single architectural seam we still control cleanly today:

1. **Phase 0a:** Persistent `workspace` entity with explicit chat visibility and 4-store memory separation (`0008`), plus immutable per-version provenance, SHA-256 `content_hash` / `inputs_hash`, mutable artifact-head staleness, and a Postgres-enforced `artifact_lineage_edge` DAG (`0009`).
2. **Phase 0b:** Unified `SandboxProvider` contract enforcing **brain outside the sandbox** (host-side credential broker + deny-by-default egress proxy) and a canonical SHA-256 hash-chained `execution_audit_log` (`0010`).

---

## Phase 0a — Data model & lineage (`0008`–`0009`)

*Phase 1 UI, presigned uploads, hybrid retrieval, and semantic diff work can begin as soon as Phase 0a merges.*

### 0A. Persistent workspace entity & 4-store memory separation (`0008`)

### Design principles

- **Workspace = the *what*; Skills = the *how***: keep concise, versioned `instructions_md` on each workspace (client, repo, or recurring domain), distinct from reusable cross-workspace Skills/prompt templates.
- **Explicit chat privacy**: shared workspaces must declare `chat_visibility_default` (`"private"` vs. `"workspace"`) rather than inheriting ambiguous ambient defaults.
- **Do not rely on ambient memory for hard rules**: separate memory into four distinct stores:
  1. **Working memory** — current turn context window.
  2. **Episodic memory** — timestamped decisions, approvals, and events.
  3. **Semantic memory** — distilled facts, constraints, glossary terms, and preferences.
  4. **Project knowledge** — durable source artifacts and files (`workspace_artifact` / `workspace_folder`).
- **Isolation opt-out**: provide `exclude_account_memory` on sensitive client workspaces so account-wide memory never leaks into scoped turns.

### Schema (`0008_universal_workspaces.sql`)

#### `workspace`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Owner / tenant scope (also mapped to `tenant_id` in audit receipts) |
| `slug` | `text NOT NULL` | URL-safe, unique per owner |
| `name` | `text NOT NULL` | Display title |
| `description` | `text` | Optional summary |
| `visibility` | `text NOT NULL DEFAULT 'private'` | `"private" \| "team"` |
| `chat_visibility_default` | `text NOT NULL DEFAULT 'private'` | `"private" \| "workspace"` |
| `root_folder_path` | `text NOT NULL DEFAULT '/'` | Root Library POSIX folder (e.g. `/projects/apollo`) |
| `instructions_md` | `text` | Concise workspace-scoped addendum |
| `instructions_version` | `integer NOT NULL DEFAULT 1` | Incremented on every `instructions_md` update |
| `exclude_account_memory` | `boolean NOT NULL DEFAULT false` | Blocks account-wide memory inside sensitive containers |
| `pinned_artifact_ids` | `jsonb NOT NULL DEFAULT '[]'` | Ordered list of key `workspace_artifact` IDs |
| `allowed_connections` | `jsonb` | Allowed MCP connections/scopes override |
| `default_model_policy` | `jsonb` | Model-tier routing policy override |
| `default_sandbox_profile` | `jsonb` | `{ isolation_class, network_policy_id, secret_broker_profile }` |
| `archived_at` | `timestamp` | Soft archive |
| `created_at` / `updated_at` | `timestamp NOT NULL DEFAULT now()` | Timestamps |

Indexes: `unique (user_id, slug)`, `index (user_id, updated_at DESC)`.

#### `workspace_memory_item`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `workspace_id` | `text NOT NULL FK -> workspace.id ON DELETE CASCADE` | Parent workspace |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Owner / tenant scope |
| `store` | `text NOT NULL` | `"episodic" \| "semantic"` (working = turn buffer; project = Library) |
| `kind` | `text NOT NULL` | `"fact" \| "decision" \| "constraint" \| "glossary" \| "preference" \| "event"` |
| `key` | `text NOT NULL` | Stable dedupe key within `(workspace_id, store)` |
| `value` | `text NOT NULL` | Concise statement (app-capped at 2,000 chars) |
| `source_chat_id` | `text FK -> chat.id ON DELETE SET NULL` | Provenance chat |
| `source_turn_id` | `text` | Provenance `eve` turn ID |
| `source_artifact_id` | `text FK -> workspace_artifact.id ON DELETE SET NULL` | Provenance artifact |
| `created_at` / `updated_at` | `timestamp NOT NULL DEFAULT now()` | Timestamps |

Indexes: `unique (workspace_id, store, key)`, `index (workspace_id, store, kind)`.

#### Nullable linkage on existing tables

- `ALTER TABLE chat ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES workspace(id) ON DELETE SET NULL;`
- `ALTER TABLE workspace_artifact ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES workspace(id) ON DELETE SET NULL;`
- Indexes: `idx_chat_workspace_updated`, `idx_workspace_artifact_workspace_updated`.

Existing rows remain valid with `workspace_id = NULL` (displayed as **Personal / Unscoped**).

### Code deliverables

- `lib/chat/workspace-context.ts` (pure `.ts` module): `slugifyWorkspaceName`, `selectMemoryItemsForBudget`, `buildWorkspaceClientContext` emitting `[workspace_context]\n{...}` with bounded `instructions_md`, pinned artifact handles, and prioritized memory items (decisions & constraints first). Respects `exclude_account_memory`.
- `lib/db/workspaces.ts`: tenant-scoped CRUD for workspaces, memory items, and chat/artifact assignment.
- `app/api/workspaces/route.ts`, `app/api/workspaces/[slug]/route.ts`, `app/api/workspaces/[slug]/memory/route.ts`, `app/actions/workspaces.ts`.
- `eve` tools (kept lean under `agent/tools/`): `workspace_get_context.ts`, `workspace_remember.ts`, `workspace_list_memory.ts`.

---

### 0B. Artifact lineage DAG, provenance & staleness hashes (`0009`)

Plain PostgreSQL handles provenance graphs reliably without a separate graph database or triplestore. Adopt W3C PROV-O / `provgraf` and OpenLineage invariants.

### `workspace_artifact_version` extensions (strictly immutable)

Keep historical version rows **strictly immutable** — never mutate staleness flags on past snapshots. Each row stores its frozen `content_hash` and frozen `inputs_hash` referencing the exact `source_version_id`s consumed at creation.

```sql
ALTER TABLE workspace_artifact_version
  ADD COLUMN IF NOT EXISTS source_chat_id text REFERENCES chat(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_turn_id text,
  ADD COLUMN IF NOT EXISTS source_tool_call_id text,
  ADD COLUMN IF NOT EXISTS run_id text,
  ADD COLUMN IF NOT EXISTS actor_type text NOT NULL DEFAULT 'human', -- human | agent | workflow | sync
  ADD COLUMN IF NOT EXISTS actor_id text,
  ADD COLUMN IF NOT EXISTS content_hash text,       -- frozen canonical SHA-256 hex
  ADD COLUMN IF NOT EXISTS inputs_hash text,        -- frozen deterministic SHA-256 of sorted upstream source_version_id hashes
  ADD COLUMN IF NOT EXISTS schema_version integer NOT NULL DEFAULT 1;
```

### `workspace_artifact` head staleness extensions (mutable current state)

Track mutable staleness strictly on the **artifact head** (`workspace_artifact`), computed by comparing the latest version's frozen `inputs_hash` against the current latest `content_hash` of its upstream artifacts:

```sql
ALTER TABLE workspace_artifact
  ADD COLUMN IF NOT EXISTS is_stale boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS stale_reason jsonb;
```

### `artifact_lineage_edge`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `workspace_id` | `text FK -> workspace.id ON DELETE SET NULL` | Optional workspace scope |
| `source_artifact_id` | `text NOT NULL FK -> workspace_artifact.id ON DELETE CASCADE` | Upstream origin (or published artifact) |
| `source_version_id` | `text FK -> workspace_artifact_version.id ON DELETE SET NULL` | Exact upstream version |
| `target_artifact_id` | `text FK -> workspace_artifact.id ON DELETE CASCADE` | Nullable strictly for `published_to` external targets (enforced by `CHECK` below) |
| `target_version_id` | `text FK -> workspace_artifact_version.id ON DELETE SET NULL` | Exact downstream version |
| `relation_type` | `text NOT NULL` | `"derived_from" \| "cited_by" \| "embedded_in" \| "generated_from_attachment" \| "published_to" \| "disputes"` |
| `external_url` | `text` | Validated `https://` URL for `published_to` |
| `external_system` | `text` | e.g. `"m365" \| "github" \| "azure" \| "linear" \| "notion" \| "shortcut"` |
| `turn_id` | `text` | Originating `eve` turn ID |
| `note` | `text` | Optional short rationale |
| `valid_from` / `valid_to` | `timestamp` | Optional bitemporal assertion window |
| `world_valid_from` / `world_valid_to` | `timestamp` | Optional bitemporal real-world window |
| `created_by` | `text NOT NULL DEFAULT 'user'` | `"user" \| "agent" \| "workflow" \| "sync"` |
| `created_at` | `timestamp NOT NULL DEFAULT now()` | Creation timestamp |

Indexes: `index (user_id, source_artifact_id)`, `index (user_id, target_artifact_id)`, `index (user_id, workspace_id)`.

Mutual-exclusion `CHECK` constraint enforcing external vs. internal target invariants at the database layer:

```sql
ALTER TABLE artifact_lineage_edge
  ADD CONSTRAINT chk_lineage_target_xor_external CHECK (
    (relation_type = 'published_to' AND target_artifact_id IS NULL AND external_url IS NOT NULL)
    OR
    (relation_type <> 'published_to' AND target_artifact_id IS NOT NULL AND external_url IS NULL AND source_artifact_id <> target_artifact_id)
  );
```

### Database-enforced DAG guard & concurrent cycle safety

- Reject self-links (also enforced by `chk_lineage_target_xor_external`) and cycles on DAG-enforced edge types (`derived_from`, `embedded_in`, `generated_from_attachment`) via a `BEFORE INSERT OR UPDATE` trigger running `WITH RECURSIVE`:
  - **Concurrency serialization**: acquire a tenant-scoped transactional advisory lock (`PERFORM pg_advisory_xact_lock(hashtext('lineage:' || NEW.user_id));`) at the very start of the trigger before running `WITH RECURSIVE`. Under PostgreSQL's default `READ COMMITTED` isolation, concurrent transactions inserting opposite edges (`A → B` and `B → A`) could otherwise each pass an unlocked check; a single lock key per tenant prevents both cycles and deadlocks.
  - Walk from `NEW.target_artifact_id` back to `NEW.source_artifact_id`.
  - Use `UNION ALL` (avoiding repeated sorting/hashing).
  - Cap recursion depth (`WHERE depth < 32`).
  - Raise an exception if a cycle or depth overflow is reached.
- On read traversals, include PostgreSQL 14+'s native `CYCLE` clause as defense in depth.

### TS/SQL `inputs_hash` parity & OpenLineage events

- Implement canonical `computeContentHash` and `computeInputsHash(upstreamVersionHashes[])` in `lib/canvas/lineage.ts` (sorted, deduplicated, length-prefixed SHA-256) and mirror the exact logic in a SQL helper function inside `0009`.
- Assert byte-for-byte parity between TypeScript and SQL with shared unit-test fixtures so staleness detection cannot silently drift.
- Add `toOpenLineageEvent(version, edges)` emitting OpenLineage-shaped JSON (`job`, `run`, `inputs`, `outputs`, `facets`) so external governance tools can consume lineage without lock-in.

### Existing tool updates

- Extend `agent/tools/canvas_create_artifact.ts` and `agent/tools/canvas_update_artifact.ts` to record `source_chat_id`, `source_turn_id`, `source_tool_call_id`, `actor_type: "agent"`, `content_hash`, and `inputs_hash`, plus optional `derivedFromArtifactIds`.
- Add `agent/tools/canvas_link_artifacts.ts` and `agent/tools/canvas_get_lineage.ts`.

---

## Phase 0b — Sandbox security & audit governance (`0010`)

*Gates Phase 2 durable runs, external connectors, and untrusted sandbox execution. Can run in parallel with Phase 1 UI work once Phase 0a merges.*

### 0C. Unified `SandboxProvider`, brain-outside-sandbox & audit log (`0010`)

### Substrate boundary & role matrix

Respect the hard OS boundary: Firecracker is Linux + KVM only — it cannot run on Windows hosts or boot Windows guests. Budget two fleets behind one governed abstraction if Windows-native isolation is required. Treat vendor-published Hyper-V boot latencies as unverified until benchmarked on our own images.

| Substrate | Isolation boundary | Guest OS | Persistence / resume | Key constraints | Role in `eve` |
| --- | --- | --- | --- | --- | --- |
| **Standard Docker** | Shared host kernel (namespaces/cgroups) | Linux | Fast start; no production-grade resume | Unsuitable for untrusted LLM-generated code; kernel exploit escapes host | `trusted_internal` deterministic transforms & local dev only |
| **Vercel Sandbox** | Firecracker microVM (dedicated kernel) | Linux (Node.js, Python) | Filesystem persists across stops, not processes | Active CPU billing; 45 min Hobby / 24 h Pro & Ent; no BYOC | `untrusted_linux` / I/O-heavy agent loops with LLM wait times |
| **Hyper-V Isolated Containers / VM** | Lightweight utility VM per container (HCS/`runhcs`) | Windows (or Linux utility VM) | Utility VM boot/stop; higher RAM footprint | Required for Windows-native binaries; second kernel to patch | `untrusted_windows` / Office & enterprise Windows automation |
| **MXC (as audited)** | GA with experimental microVM backend | Linux | Implementation-dependent | Validate CVE/escape posture before multi-tenant use | **Policy-flagged** (`ALLOW_MXC_EXPERIMENTAL_MICROVM`, default `false`) — must not block Phase 0b exit |
| *Reference: E2B / Kata* | Firecracker / Kata microVM | Linux | Memory-preserving pause, snapshot fork (up to 20 copies) | E2B Cloud/BYOC/Embed; Kata 4.3.0+ required after Oct 21, 2026 advisories | Benchmark option if live RAM pause/resume, VPC residency, or K8s is needed |

### Unified `SandboxProvider` interface (`lib/execution/types.ts`)

Callers request an **isolation class** (`"trusted_internal" | "untrusted_linux" | "untrusted_windows" | "stateful_devbox"`) and a policy profile — never a hardcoded runtime name:

```ts
export type IsolationClass =
  | "trusted_internal"
  | "untrusted_linux"
  | "untrusted_windows"
  | "stateful_devbox";

export type ContainmentState = "requested" | "confirmed" | "failed" | "unknown";

export interface SandboxProvider {
  readonly backend: "docker" | "vercel-sandbox" | "hyperv" | "mxc";
  readonly capabilities: {
    readonly pauseResume: boolean;
    readonly snapshot: boolean;
    readonly windowsGuest: boolean;
  };
  create(profile: SandboxProfile): Promise<SandboxHandle>;
  exec(handle: SandboxHandle, req: ExecRequest): Promise<ExecResult>;
  fsRead(handle: SandboxHandle, path: string): Promise<Uint8Array>;
  fsWrite(handle: SandboxHandle, path: string, content: Uint8Array): Promise<void>;
  pause?(handle: SandboxHandle): Promise<void>;
  resume?(handle: SandboxHandle): Promise<void>;
  snapshot?(handle: SandboxHandle): Promise<{ readonly snapshotId: string }>;
  destroy(handle: SandboxHandle, opts?: { readonly rollback?: boolean }): Promise<ContainmentState>;
  getContainmentStatus(handle: SandboxHandle): Promise<ContainmentStatus>;
}
```

### Defense in depth: brain outside the sandbox

Keep the agent loop, memory, and real credentials **outside** the sandbox; launch isolated compute strictly for code-execution steps:

1. **Credential exposure**: inject placeholder env vars (`__CRED_BROKER_GITHUB__`, etc.) into guests — never real API keys or mounted secrets. A host-side credential broker / egress proxy swaps placeholders for scoped real tokens solely for allow-listed destination hosts.
2. **Outbound data exfiltration**: NAT is not an egress policy. Route all sandbox traffic through an external, deny-by-default egress proxy with domain/CIDR allow-lists, blocking private/link-local addresses and cloud metadata endpoints (`169.254.169.254`, etc.), with rules read-only from inside the guest.
3. **Indirect prompt injection (OWASP LLM01)**: minimize scoped capabilities, require human approval for irreversible writes, and log every retrieval (`retrieval_doc_ids[]`) and action.

### Tamper-evident `execution_audit_log` (`0010_execution_audit_log.sql`)

Standard: **tamper-evident** (not overstated as "immutable" or "tamper-proof"), using canonical SHA-256 hash chaining. Internal hash-chain verification proves internal consistency relative to a trusted chain head — not independent immutability on its own. Phase 0b implements internal chain verification plus external observability/WORM `audit_chain_anchor` checkpoints; optional external **RFC 3161 trusted timestamping (TSA)** is explicitly deferred to Phase 2/3. Stored centrally in the governance layer — never inside MCP servers or sandboxes.

| Field group | Required columns | Purpose & alignment |
| --- | --- | --- |
| **Correlation & ordering** | `event_id` (UUIDv7/ULID), `chain_seq` (`bigint NOT NULL`), `event_time`, `observed_time`, `run_id`, `trace_id`, `span_id`, `parent_id`, `event_name`, `schema_version`, `nonce` | Monotonic per-tenant sequence + time-sortable causal chain matching OpenTelemetry; `nonce` blocks replay attacks |
| **Identity & authority** | `tenant_id`, `workspace_id`, `actor_type`, `actor_id`, `agent_id`, `agent_version`, `active_role`, `credential_id` *(never secret value)*, `scopes` (`text[]`) | Delegated authority and machine vs. human identity |
| **Policy & approval** | `policy_id`, `policy_version`, `verdict` (`allow\|restrict\|challenge\|deny\|monitor`), `risk_class`, `approval_id`, `approver_id`, `approval_expiry`, `action_digest` | Records denied attempts and binds HITL sign-off to exact parameters |
| **Environment & inputs** | `provider`, `isolation_class`, `image_digest`, `repo_commit`, `network_policy_version`, `request_payload_hash`, `retrieval_doc_ids` (`text[]`) | Deterministic replay without re-running models; OWASP LLM08:2025 retrieval logging |
| **Action & actual effects** | `tool_or_cmd`, `target`, `sanitized_args_ref`, `exit_code`, `duration_ms`, `affected_resources` (`jsonb`), `before_after_digests` (`jsonb`), `produced_artifact_versions` (`text[]`), `error_class` | Distinguishes forwarded tool call from actual database/file mutation |
| **Lifecycle & chain** | `status`, `termination_reason`, `credential_revoked` (`requested\|confirmed\|failed\|unknown`), `sandbox_deleted` (same enum), `prev_event_hash`, `event_hash` | Tracks containment (no dangling tokens/volumes) and detects tampering/gaps |

### Concurrent write ordering & external chain anchoring

Hash chaining detects modifications only relative to a trusted chain head. Add two companion tables in `0010_execution_audit_log.sql`:

- **`audit_chain_head`** (`tenant_id text PK`, `head_seq bigint NOT NULL`, `head_event_id text NOT NULL`, `head_event_hash text NOT NULL`, `updated_at timestamp NOT NULL DEFAULT now()`): every audit insert runs in a transaction that executes `SELECT ... FROM audit_chain_head WHERE tenant_id = $1 FOR UPDATE`, assigns `chain_seq = head_seq + 1` and `prev_event_hash = head_event_hash`, writes the row, and advances the head atomically so concurrent writes can never fork the chain.
- **`audit_chain_anchor`** (`id text PK`, `tenant_id text NOT NULL`, `head_seq bigint NOT NULL`, `head_event_hash text NOT NULL`, `anchor_target text NOT NULL`, `anchor_receipt jsonb NOT NULL`, `anchored_at timestamp NOT NULL DEFAULT now()`): records periodic checkpoints — and immediate checkpoints for high-risk or `deploy` events — to an external store outside the primary Postgres account (e.g., Sentry/observability event receipt or WORM object-storage snapshot in Phase 0b; optional external **RFC 3161 TSA** receipt deferred to Phase 2/3).

> **Retention note (EU deployments):** Secondary EU AI Act guidance specifies **6 months** minimum retention for operational logs and **10 years** for technical documentation. Partition/archive `execution_audit_log` accordingly.

### Consolidation targets

- `lib/execution/policy.ts` — pure secret redaction, risk classification, egress/host-escape hard denies.
- `lib/execution/hash-chain.ts` — canonical SHA-256 `computeAuditEventHash` + `verifyAuditHashChain`.
- `lib/execution/adapters/{docker,vercel-sandbox,hyperv-mxc}.ts` — wrapping existing modules (`lib/mxc/client.ts` keeps its `/* turbopackIgnore: true */` guards).
- `lib/execution/service.ts` — single entry point routing `agent/tools/bash.ts`, `agent/sandbox.ts`, and `lib/canvas/vfs-sandbox-server.ts`.

---

## Incremental delivery slices (`0a.1`–`0a.3` & `0b.1`–`0b.3`)

Do **not** ship Phase 0 as a single monolithic change. Each slice leaves the repository green and verifiable:

### Phase 0a slices (unblocks Phase 1 immediately on merge)
1. **Slice 0a.1 — Pure workspace & lineage contracts + tests**: `lib/chat/workspace-context.ts`, `lib/canvas/lineage.ts`, and their `lib/__tests__/*.test.ts` suites (including shared `inputs_hash` test fixtures).
2. **Slice 0a.2 — Manual Drizzle migrations (`0008`–`0009`) & integrity constraints**: `workspace`, `workspace_memory_item`, `workspace_artifact_version` (immutable provenance/hashes), `workspace_artifact` (mutable `is_stale`/`stale_reason`), `artifact_lineage_edge` (`CHECK` constraint + `pg_advisory_xact_lock` DAG trigger), and `meta/_journal.json` entries.
3. **Slice 0a.3 — Tenant-scoped workspace/lineage DB access, APIs & `eve` tools**: `lib/db/{workspaces,lineage}.ts`, `app/api/workspaces/**`, `app/actions/workspaces.ts`, `agent/tools/workspace_*.ts`, and `agent/tools/canvas_{link_artifacts,get_lineage}.ts`.

### Phase 0b slices (gates Phase 2 & untrusted sandbox execution)
1. **Slice 0b.1 — Pure execution, policy & hash-chain contracts + tests**: `lib/execution/{types,policy,hash-chain}.ts` and their `lib/__tests__/*.test.ts` suites.
2. **Slice 0b.2 — Manual Drizzle migration (`0010`)**: `execution_audit_log`, `audit_chain_head`, `audit_chain_anchor`, and `meta/_journal.json` entry.
3. **Slice 0b.3 — Unified `SandboxProvider` & `eve` execution wiring**: `lib/execution/adapters/*`, `lib/execution/service.ts`, credential broker/egress boundary, `ALLOW_MXC_EXPERIMENTAL_MICROVM` policy flag (default `false`), and routing `agent/tools/bash.ts`, `agent/sandbox.ts`, and `lib/canvas/vfs-sandbox-server.ts` through the service.

---

## Exit criteria & verification gates

### Phase 0a exit gate (unblocks Phase 1)
- `node --test lib/__tests__/workspace-context.test.ts lib/__tests__/artifact-lineage.test.ts` passes.
- Direct SQL tests confirm:
  - `chk_lineage_target_xor_external` rejects `published_to` with `target_artifact_id` set and rejects internal edges with `external_url` set or `source_artifact_id = target_artifact_id`.
  - Advisory-locked `artifact_lineage_edge` trigger rejects self-links, multi-hop cycles, depth `>= 32`, and **two-transaction concurrent opposite-direction inserts (`A → B` and `B → A`)**.
  - Historical `workspace_artifact_version` rows remain immutable (no `is_stale` column); staleness updates only `workspace_artifact`.
- TS/SQL `inputs_hash` parity fixture tests pass identically.

### Phase 0b exit gate (gates Phase 2 & untrusted execution)
- `node --test lib/__tests__/execution-policy.test.ts lib/__tests__/audit-hash-chain.test.ts` passes.
- Concurrent audit inserts produce gap-free monotonic `chain_seq` per tenant via `audit_chain_head` (`SELECT ... FOR UPDATE`); `verifyAuditHashChain` detects modified, reordered, or deleted rows relative to an anchored `audit_chain_anchor` receipt (RFC 3161 external TSA explicitly deferred to Phase 2/3).
- **Sandbox capability-gated verification**:
  - **Mandatory for initial deployment (`untrusted_linux` / `vercel-sandbox`)**: smoke test executes with **zero real secrets** inside guest environment variables and confirms the egress proxy blocks non-allow-listed domains and metadata IPs.
  - **Capability-gated (`untrusted_windows` / `hyperv`)**: unit/contract tests always run in CI; the live Windows utility-VM isolation smoke test is gated on `capabilities.windowsGuest && hostReachable` so an offline remote Hyper-V host does not block initial cloud deployments.
  - **Policy-flagged (`mxc` experimental microVM)**: stays disabled behind `ALLOW_MXC_EXPERIMENTAL_MICROVM=false` and does not block Phase 0b exit.
