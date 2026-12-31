# Phase 4 — Governed execution orchestration & audit log

> **Migration required:** `lib/db/migrations/0010_execution_audit_log.sql` (manual idempotent SQL + append to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** [Phase 2 — Persistent workspaces](./phase-2-persistent-workspaces-and-memory.md).

## Objective

Place Docker, Vercel Sandbox, and Hyper-V (MXC) behind a **single governed `ExecutionService` contract** so `eve` requests execution through policy checks, approval gates, resource limits, and immutable audit logging — rather than talking to each backend directly with divergent rules.

## Current code to consolidate

- `agent/sandbox.ts` — sandbox selection & lifecycle.
- `agent/tools/bash.ts` — shell execution routing and container tracking.
- `lib/mxc/client.ts` — Hyper-V / MXC FastMCP, SSH, and local PowerShell Direct logic.
- `lib/canvas/vfs-sandbox-server.ts` — sandbox file transfer helpers.
- `user_sandbox_preference` (`lib/db/schema.ts`) — per-user backend configuration.

## Database schema (`0010_execution_audit_log.sql`)

### `execution_audit_log`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Acting user |
| `workspace_id` | `text FK -> workspace.id ON DELETE SET NULL` | Active workspace |
| `chat_id` | `text FK -> chat.id ON DELETE SET NULL` | Originating chat |
| `turn_id` | `text` | `eve` turn ID |
| `backend` | `text NOT NULL` | `"docker" \| "vercel-sandbox" \| "mxc" \| "hyperv"` |
| `operation` | `text NOT NULL` | `"exec" \| "read_file" \| "write_file" \| "transfer_in" \| "transfer_out" \| "screenshot" \| "network_toggle" \| "snapshot_reset"` |
| `risk_tier` | `text NOT NULL` | `"read_only" \| "workspace_write" \| "network_egress" \| "destructive" \| "deploy"` |
| `policy_decision` | `text NOT NULL` | `"allow" \| "require_approval" \| "deny"` |
| `approval_status` | `text` | `"not_required" \| "approved" \| "denied"` |
| `command_summary` | `text NOT NULL` | Redacted command or path (never raw secrets/tokens) |
| `cwd` | `text` | Normalized sandbox cwd |
| `exit_code` | `integer` | Nullable for non-exec operations |
| `duration_ms` | `integer` | Execution time |
| `disposable` | `boolean NOT NULL DEFAULT false` | True when executed with snapshot rollback |
| `error_summary` | `text` | Truncated stderr/error message (max 1,000 chars) |
| `created_at` | `timestamp NOT NULL DEFAULT now()` | Timestamp |

Indexes: `index (user_id, created_at DESC)`, `index (workspace_id, created_at DESC)`, `index (chat_id, created_at DESC)`.

## Service & policy architecture

### `lib/execution/types.ts`

Define the backend-neutral interface:

```ts
export type ExecutionBackend = "docker" | "vercel-sandbox" | "mxc" | "hyperv";
export type ExecutionRiskTier =
  | "read_only"
  | "workspace_write"
  | "network_egress"
  | "destructive"
  | "deploy";

export type ExecutionPolicyDecision = "allow" | "require_approval" | "deny";

export interface ExecutionAdapter {
  readonly backend: ExecutionBackend;
  exec(req: ExecutionExecRequest): Promise<ExecutionExecResult>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, content: Uint8Array): Promise<void>;
  healthCheck(): Promise<{ readonly ok: boolean; readonly detail?: string }>;
  release?(opts?: { readonly rollback?: boolean }): Promise<void>;
}
```

### `lib/execution/policy.ts` (pure module)

- `redactSecrets(text: string): string` — scrubs API keys, Bearer tokens, URLs with embedded credentials, `DATABASE_URL`, `*_TOKEN`, `*_SECRET`, `*_KEY` assignments before writing to `execution_audit_log`.
- `classifyCommandRisk(command: string, opts?: { disposable?: boolean }): ExecutionRiskTier`
  - `read_only`: `ls`, `cat`, `git status`, `git diff`, `node -v`, test runners without write flags.
  - `workspace_write`: file edits, package installs inside `/workspace`, builds.
  - `network_egress`: `curl`, `wget`, `git push`, enabling Hyper-V network adapter.
  - `destructive`: `rm -rf`, `git reset --hard`, `git push --force`, `DROP TABLE`, deleting outside `/workspace`.
  - `deploy`: `vercel deploy`, `vercel --prod`, publishing releases.
- `evaluateExecutionPolicy(input): { decision: ExecutionPolicyDecision; reason: string; riskTier: ExecutionRiskTier }`
  - Hard-deny host drive escapes (e.g. outside `/workspace` on Linux or `C:\workspace` on MXC) and credential exfiltration patterns.
  - Require `ask_question` approval for `destructive` (unless `disposable: true` on MXC), `deploy`, and `network_egress` toggles.
  - Allow `read_only` and standard `workspace_write` inside isolated sandboxes.

### `lib/execution/adapters/`

- `docker.ts` — wraps Docker exec/copy with strict `/workspace` containment.
- `vercel-sandbox.ts` — wraps Vercel Sandbox runtime.
- `hyperv-mxc.ts` — wraps `lib/mxc/client.ts` (preserving FastMCP → SSH → local PowerShell Direct fallback and `disposable` snapshot rollback).

### `lib/execution/service.ts`

- Single entry point `executeGoverned(ctx, req)`:
  1. Resolve backend (workspace `default_sandbox` → user `activeSandbox` → fallback).
  2. Classify risk and evaluate policy.
  3. Enforce `deny` immediately (still writing an audit row) or surface `require_approval` so `agent/tools/bash.ts` / `mxc_*` pauses via `eve` HITL (`ask_question` or approval hook).
  4. Execute via the selected `ExecutionAdapter` with explicit timeout and bounded stdout/stderr capture.
  5. Record redacted `execution_audit_log` row and emit optional Sentry metric.

## Refactoring existing entry points

- Route `agent/tools/bash.ts` and `lib/canvas/vfs-sandbox-server.ts` through `executeGoverned`.
- Keep `lib/mxc/client.ts` as the low-level transport used by `lib/execution/adapters/hyperv-mxc.ts` (preserving the `/* turbopackIgnore: true */` guards and ensuring no whole-project NFT trace regressions).

## Experience Layer

- `app/api/execution/audit/route.ts` (`GET`) — paginated, filterable by `workspaceId`, `backend`, `riskTier`, and `decision` (scoped to `viewer.id`).
- Add an **Execution Audit** tab in `/settings` (and compact per-workspace view on `/workspaces/[slug]`) showing recent commands, backend used, risk badge, decision/approval state, exit code, and duration.
- Upgrade `components/chat/sandbox-telemetry-badge.tsx` to display active backend health and a link to the audit log.

## Security & invariants

- **Never persist unredacted commands, env dumps, or tokens** in `execution_audit_log`.
- **Never swallow non-zero exit codes** (`|| true` stays banned).
- Every backend retains its native containment boundary (`/workspace` for Linux, `C:\workspace` for Hyper-V MXC).

## Tests & verification

- Add `lib/__tests__/execution-policy.test.ts` covering:
  - `redactSecrets` scrubbing Bearer tokens, DSNs, and env assignments
  - `classifyCommandRisk` across all 5 tiers
  - `evaluateExecutionPolicy` allow/approval/deny behavior including `disposable: true` and path-escape denial
- Verify:
  ```bash
  node --test lib/__tests__/*.test.ts
  .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json
  ```
