# Phase 5 — Durable background jobs, schedules, and selective specialist agents

> **Migration required:** `lib/db/migrations/0011_workspace_jobs_and_schedules.sql` (manual idempotent SQL + append to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** Phases 2–4 ([workspaces](./phase-2-persistent-workspaces-and-memory.md), [lineage](./phase-3-artifact-lineage-and-cross-canvas.md), [governed execution](./phase-4-governed-execution-orchestration.md)).
>
> **Before coding:** Read `node_modules/eve/docs/schedules.mdx` and `node_modules/eve/docs/dynamic-schedules.mdx` per `AGENTS.md`.

## Objective

Surface long-running `eve@1.30.0` workflow runs, scheduled checks, and pending HITL approvals in a **unified Activity & Jobs drawer** — so users can kick off multi-step work, close a chat tab, monitor progress, approve consequential actions, and jump straight to produced Library artifacts.

## Database schema (`0011_workspace_jobs_and_schedules.sql`)

### `workspace_job`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `workspace_id` | `text FK -> workspace.id ON DELETE SET NULL` | Associated workspace |
| `chat_id` | `text FK -> chat.id ON DELETE SET NULL` | Originating chat |
| `eve_session_id` | `text` | Underlying `eve` session ID |
| `workflow_run_id` | `text` | Durable workflow run ID (when applicable) |
| `kind` | `text NOT NULL` | `"agent_run" \| "schedule" \| "pipeline" \| "sandbox_task" \| "export"` |
| `title` | `text NOT NULL` | Human-readable label |
| `status` | `text NOT NULL` | `"queued" \| "running" \| "waiting_approval" \| "succeeded" \| "failed" \| "cancelled"` |
| `progress_current` | `integer NOT NULL DEFAULT 0` | Completed steps |
| `progress_total` | `integer` | Nullable if indeterminate |
| `pending_prompt` | `text` | Summary of approval/question blocking this job |
| `output_artifact_ids` | `jsonb NOT NULL DEFAULT '[]'` | Produced `workspace_artifact` IDs |
| `error_summary` | `text` | Truncated failure detail |
| `cron_expression` | `text` | Set when `kind = "schedule"` |
| `next_run_at` | `timestamp` | Next scheduled execution |
| `last_run_at` | `timestamp` | Last execution timestamp |
| `created_at` / `updated_at` | `timestamp NOT NULL DEFAULT now()` | Audit timestamps |

Indexes: `index (user_id, status, updated_at DESC)`, `index (workspace_id, updated_at DESC)`.

## Pure helpers

Create `lib/jobs/status.ts` (zero DB/React imports):

- `isTerminalJobStatus(status)`
- `countAttentionJobs(jobs)` — counts `waiting_approval` + unread `failed` items for the sidebar badge.
- `formatJobProgressLabel(job)` — e.g. `"Step 3/5"`, `"Waiting for approval"`, `"Next run: Mon 09:00"`.
- `canCancelJob(job)` / `canRetryJob(job)` state guards.

## Backend & `eve` integration

- `lib/db/jobs.ts`:
  - `createWorkspaceJob`, `updateWorkspaceJobStatus`, `listWorkspaceJobs`, `getWorkspaceJob`, `recordJobOutputArtifact` (all strictly `userId`-scoped).
- `app/api/jobs/route.ts` (`GET`, `POST`) and `app/api/jobs/[id]/route.ts` (`GET`, `PATCH`, `DELETE`).
- Wire `eve` lifecycle events (in `app/api/chats/[id]/events/route.ts` and `snapshot/route.ts` hooks or dedicated server calls) to keep `workspace_job` synced on `turn.paused` / `interaction.opened` → `waiting_approval`, `turn.settled` → `succeeded`, `turn.failed` → `failed`.
- Add `eve` schedule management helper tools under `agent/tools/` (`job_list.ts`, `job_create_schedule.ts`) wrapping `eve@1.30.0`'s documented schedule APIs so users can say *"Every Monday morning, summarize new Linear issues into my Apollo status doc."*

## Experience Layer

1. **Global Activity & Jobs drawer** (`components/workspace/jobs-drawer.tsx`):
   - Triggered from the sidebar header and `Cmd/Ctrl+K` palette, showing a compact badge count when jobs are `running` or `waiting_approval`.
   - Tabs: **Active**, **Needs Approval**, **Scheduled**, **History**.
   - Each card shows status chip, progress bar (when `progress_total` is known), workspace pill, elapsed/next-run time, **Open Chat**, and clickable **Output Artifacts** pills.
2. **Schedule editor panel**:
   - Create, pause, resume, run-now, and delete recurring workspace jobs without leaving the app.
3. **Notification polish**:
   - Non-intrusive toast when a background job finishes or pauses for approval (clicking jumps straight to the chat/interaction).

## Specialist subagent graduation criteria

Do **not** split the primary orchestrator into 8 autonomous agents up front. Follow the proven pattern established by `agent/subagents/pmbok-specialist/` — introduce a dedicated nested subagent **only** when at least two of these hold:

1. **Context isolation is required**: the sub-task reads large raw inputs whose noise would degrade the parent conversation.
2. **Scoped credentials/connections**: the subagent needs a strictly narrower set of MCP/external tools (least privilege).
3. **Strict structured output contract**: the parent expects deterministic JSON (`outputSchema`) before publishing or linking artifacts.
4. **Parallel fan-out**: multiple independent stages can execute concurrently (like `stakeholder-register` and `project-charter` in `pmbok-specialist`).

Candidate future specialists (only add once triggered by real usage):

| Subagent | Trigger condition | Output contract |
| --- | --- | --- |
| `research-analyst` | Multi-source web + workspace research routinely bloats main chat history | Structured evidence brief with validated `https://` citations linked via `cites` |
| `quality-reviewer` | Independent QA check needed against requirements doc + tests before closing a board/PR | Findings list (`severity`, `evidence`, `remediation`) linked via `verifies` |
| `release-engineer` | Governed deploy/PR pipeline requires strict separation from drafting tools | Release checklist + verified deploy status linked via `published_to` |

## Tests & verification

- Add `lib/__tests__/workspace-jobs.test.ts` covering terminal checks, attention badge counts, progress formatting, and cancel/retry state guards.
- Verify:
  ```bash
  node --test lib/__tests__/*.test.ts
  .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json
  .\node_modules\.bin\eve.cmd build
  ```
- End-to-end smoke check: trigger a multi-step job that pauses at `ask_question`, verify it appears under **Needs Approval** with a badge count, approve it from the linked chat, and confirm the job transitions to `succeeded` with its output artifact linked directly inside the drawer.
