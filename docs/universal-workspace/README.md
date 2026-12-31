# Universal workspace architecture & implementation plan

Roadmap for evolving `eve-chat-template` from a chat-first interface with canvases and sandboxes into a **persistent, context-aware universal work environment** — without rebuilding enterprise tools from scratch.

## Strategic stance

**Intelligent orchestration environment + native canvases**, not a standalone replacement for Microsoft 365, GitHub, Azure, Notion, Linear, or Shortcut:

- **Native canvases** (`document`, `sheet`, `slides`, `board`, `media`, `browser`) serve as the fast, AI-native drafting, simulation, diffing, and review surface.
- **External systems** (Notion, Linear, Shortcut, GitHub, Atlassian, Sentry, and future enterprise connectors) remain the systems of record and publish targets via Vercel Connect, `eve` connections, and export/import pipelines.
- **One orchestrator first**: extend the existing `eve@1.30.0` agent with governed tools and workspace context before introducing additional autonomous subagents. Only graduate workflows into nested subagents (like `agent/subagents/pmbok-specialist/`) when isolated context, credentials, or structured output schemas deliver measurable value.

## Five-layer architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. Experience Layer                                                     │
│    Chat, Multi-Tab CanvasHost, /library, /templates, /workspaces,       │
│    Global Cmd/Ctrl+K Palette, Activity & Jobs Drawer                    │
├─────────────────────────────────────────────────────────────────────────┤
│ 2. Intelligence Layer                                                   │
│    eve@1.30.0 orchestrator, prepareSend context builders                │
│    ([workspace_context], [chat_attachments], [workspace_canvas_context])│
│    scoped memory, cross-canvas tools, selective subagents               │
├─────────────────────────────────────────────────────────────────────────┤
│ 3. Workspace Layer                                                      │
│    workspace, workspace_memory_item, workspace_folder,                  │
│    workspace_artifact, workspace_artifact_version,                      │
│    workspace_artifact_link (lineage & provenance)                       │
├─────────────────────────────────────────────────────────────────────────┤
│ 4. Execution Layer                                                      │
│    ExecutionService -> Docker | Vercel Sandbox | Hyper-V (MXC)          │
│    durable workflows, eve schedules, background jobs, connectors        │
├─────────────────────────────────────────────────────────────────────────┤
│ 5. Governance Layer (cross-cutting across all 4 layers)                 │
│    Better Auth identity, userId tenant scoping, policy risk tiers,      │
│    ask_question HITL approvals, execution_audit_log, provenance         │
└─────────────────────────────────────────────────────────────────────────┘
```

## Verified current baseline vs. target gaps

| Layer | Already built in this repo | Key gap addressed by this plan |
| --- | --- | --- |
| **Experience** | Split chat + canvas (`app/_components/session-chat-page.tsx`, `components/canvas/canvas-host.tsx`), `/library`, `/templates`, `cmdk` installed, `PromptQueue`, `100,000`-char composer (`lib/chat/limits.ts`) | No unified composer attachments, multi-tab canvas bar, global `Cmd/Ctrl+K` palette, workspace switcher, or background jobs drawer |
| **Intelligence** | `eve@1.30.0` durable sessions, `agent/instructions.md`, `agent/tools/vfs_*.ts`, `agent/tools/browser_*.ts`, `agent/subagents/pmbok-specialist/`, chunked snapshots (`lib/chat/events.ts`), `shouldResumeSavedChat` guard | No `[chat_attachments]` or `[workspace_context]` injection, no workspace-scoped memory tools, no cross-canvas lineage/transform tools |
| **Workspace** | Unified `workspace_folder`, `workspace_artifact`, and `workspace_artifact_version` tables (`lib/db/schema.ts`, migration `0007_workspace_filesystem.sql`) across all 6 canvas kinds | No `workspace` / project grouping table, no `workspace_memory_item` table, no `workspace_artifact_link` edge table, no per-version turn/chat provenance columns |
| **Execution** | `user_sandbox_preference` supporting `docker`, `vercel-sandbox`, `mxc`, and `hyperv`; `agent/sandbox.ts`; `agent/tools/bash.ts`; `lib/mxc/client.ts`; `POST /api/library/copy-{to,from}-sandbox` | Execution logic is split across modules without a single `ExecutionService` contract, risk-tier policy engine, or audit log |
| **Governance** | Better Auth sessions, `userId`-scoped queries, SSRF checks (`lib/canvas/browser-url.ts`), URL/image sanitization, `ask_question` HITL, Sentry telemetry | No centralized `execution_audit_log`, no command risk classification gate, no cross-layer artifact lineage (`derived_from` → `published_to`) |

## Phased implementation roadmap

| Phase | Document | Scope | Migration | Primary new / updated files | Depends on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Phase 1 | [phase-1-unified-attachments.md](./phase-1-unified-attachments.md) | Unified composer attachments across chat, `/library`, and canvases; large-paste conversion; clickable message provenance chips | None | `lib/chat/attachments.ts`, `lib/chat/prompt-queue.ts`, `lib/chat/provisional-chat.ts`, `components/chat/composer.tsx`, `components/library/library-picker-dialog.tsx`, `components/chat/message.tsx`, `app/_components/agent-chat.tsx`, `agent/instructions.md` | — | Planned *(detailed draft also in [../composer-attachments/implementation-plan.md](../composer-attachments/implementation-plan.md))* |
| Phase 2 | [phase-2-persistent-workspaces-and-memory.md](./phase-2-persistent-workspaces-and-memory.md) | First-class workspaces/projects, scoped memory, default connections/sandbox profile, multi-tab `CanvasHost`, `Cmd/Ctrl+K` palette | `0008_universal_workspaces.sql` | `lib/db/schema.ts`, `lib/db/workspaces.ts`, `lib/chat/workspace-context.ts`, `app/api/workspaces/**`, `app/actions/workspaces.ts`, `app/(chat)/workspaces/**`, `components/workspace/**`, `components/canvas/canvas-host.tsx`, `agent/tools/workspace_*.ts` | Phase 1 | Planned |
| Phase 3 | [phase-3-artifact-lineage-and-cross-canvas.md](./phase-3-artifact-lineage-and-cross-canvas.md) | Universal artifact relationship graph, per-version provenance, cross-canvas orchestration tools, drag-and-drop chips, lineage drawer | `0009_artifact_lineage_and_provenance.sql` | `lib/canvas/lineage.ts`, `lib/db/lineage.ts`, `app/api/artifacts/[id]/lineage/route.ts`, `components/canvas/lineage-drawer.tsx`, `agent/tools/canvas_link_artifacts.ts`, `agent/tools/canvas_get_lineage.ts`, `agent/tools/canvas_transform_artifact.ts` | Phases 1–2 | Planned |
| Phase 4 | [phase-4-governed-execution-orchestration.md](./phase-4-governed-execution-orchestration.md) | Unified `ExecutionService` over Docker, Vercel Sandbox, and Hyper-V (MXC); policy engine; `ask_question` approval gates; audit log | `0010_execution_audit_log.sql` | `lib/execution/types.ts`, `lib/execution/policy.ts`, `lib/execution/service.ts`, `lib/execution/adapters/{docker,vercel-sandbox,hyperv-mxc}.ts`, `agent/sandbox.ts`, `agent/tools/bash.ts`, `lib/mxc/client.ts`, `app/api/execution/audit/route.ts` | Phase 2 | Planned |
| Phase 5 | [phase-5-background-workflows-and-agents.md](./phase-5-background-workflows-and-agents.md) | Durable background jobs, `eve` schedules UI, global Activity & Jobs drawer, approval notifications, specialist subagent graduation criteria | `0011_workspace_jobs_and_schedules.sql` | `lib/db/jobs.ts`, `app/api/jobs/**`, `components/workspace/jobs-drawer.tsx`, `agent/tools/job_*.ts`, optional `agent/subagents/*` | Phases 2–4 | Planned |

## Related plans already in this repository

- [docs/composer-attachments/implementation-plan.md](../composer-attachments/implementation-plan.md) — operational breakdown for Phase 1.
- [docs/workspace-canvas/README.md](../workspace-canvas/README.md) — 6-kind canvas suite (completed Phases 1–6).
- [docs/workspace-library/README.md](../workspace-library/README.md) — Postgres virtual filesystem and sandbox transfer (completed Phases 1–4).
- [docs/chat-template-enhancements/README.md](../chat-template-enhancements/README.md) — templating engine, versioning, preview, and interactivity (completed Phases 1–4).

## How to execute this plan step by step

When starting a new session to implement any phase:

1. Read this `README.md` and only the single target phase file (keeps context sharp).
2. Read the referenced `eve` docs under `node_modules/eve/docs/` before touching `eve` internals (per `AGENTS.md`).
3. Keep each phase behind minimal, testable PRs/commits:
   - Pure domain helpers + unit tests first (`lib/chat/*.ts`, `lib/canvas/*.ts`, `lib/execution/*.ts`).
   - Manual idempotent SQL migration + `lib/db/migrations/meta/_journal.json` update + DB queries next.
   - API routes / Server Actions + `eve` tools next.
   - UI components last, wrapped properly for Next.js 16 PPR.
4. Update the **Status** column in this file when a phase is merged and verified.

## Repository invariants & verification checklist

### Hard invariants

- **Lowercase `eve`**: always write `eve` in lowercase in user-facing copy, docs, prompts, and comments (except exact external titles/env vars).
- **No root `"type": "module"`**: keep `"type": "module"` omitted from `package.json` — Vercel's `___next_launcher.cjs` requires CommonJS resolution for compiled `.next/server/app/.../page.js` routes.
- **Manual Drizzle migrations**: write `0008_*.sql`–`0011_*.sql` manually with `IF NOT EXISTS` DDL and append to `lib/db/migrations/meta/_journal.json`. Do **not** run `drizzle-kit generate` (pre-existing `0003`/`0004` snapshot collision).
- **Strict tenant scoping**: scope every query, route handler, Server Action, tool, and audit log entry by authenticated `userId`.
- **Next.js 16 PPR (`cacheComponents: true`)**: wrap any `usePathname()`, `useSearchParams()`, or request-time server read inside `<Suspense>`.
- **Safe `chat_event` persistence**: always persist events through the chunked/incremental helpers in `lib/chat/events.ts` and `lib/db/queries.ts` (never bulk-insert unbounded event arrays into Postgres).
- **No silent error masking**: never append `|| true` or `--silent` to tests, migrations, or build commands.
- **Local `.ts` extension convention**: pure modules under `lib/` tested by `node --test` use relative `.ts` imports so Node runs them directly with type-stripping.

### Verification commands

```bash
# Unit tests
node --test lib/__tests__/*.test.ts

# Typecheck (Windows sandbox friendly)
.\node_modules\.bin\next.cmd typegen; if ($LASTEXITCODE -eq 0) { .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json }

# eve build check
.\node_modules\.bin\eve.cmd build

# Full Next.js build (run outside Windows sandbox if Turbopack hits os error 80)
pnpm build
```
