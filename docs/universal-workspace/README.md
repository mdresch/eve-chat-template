# Universal workspace architecture & implementation plan (v2.2)

Contract-hardened, governance-first blueprint for evolving `eve-chat-template` from an AI chat interface with canvases and sandboxes into a **unified, AI-native orchestration cockpit** with durable, chat-independent artifacts — without attempting to rebuild Microsoft 365, GitHub, Azure, Linear, or Notion as standalone replacements.

> **Outcome framework:** Every phase links three measurable dimensions:
> `Technical correctness → Operational trust → User productivity`
> Technical gates ensure schemas, isolation, and lineage hold; trust gates ensure interrupted/failed runs stay safe and legible; user-outcome metrics ensure complex work gets genuinely faster and easier.

## Strategic positioning: orchestration cockpit vs. standalone platform

The defining product trap in the AI workspace category is treating a chat container as a standalone system of record. External SaaS platforms remain authoritative for organizational records, while `eve` owns working artifacts, cross-canvas synthesis lineage, governed sandbox execution, and scheduled workflows.

| Strategic dimension | Standalone work platform | Intelligent orchestration environment | Recommended hybrid for `eve` |
| --- | --- | --- | --- |
| **System of record** | `eve` owns all docs, tasks, tickets, and repos | External SaaS (M365, GitHub, Azure, Linear, Notion, Shortcut) remain authoritative | External systems remain authoritative for org records; `eve` owns working artifacts and synthesis lineage |
| **Switching cost and adoption** | High (users must abandon existing tools) | Low (slots directly over current stack) | Low initial friction, with stickiness driven by cross-canvas synthesis |
| **Integration pattern** | Export-only walled garden | Governed MCP + OAuth 2.1 gateway | Governed MCP gateway (read-first, approval-gated writes) plus one-way publish/export pipelines |
| **Sync complexity** | Minimal internally; isolated externally | Bidirectional sync risks loops and conflicts | One-way publish/export by default; bidirectional sync strictly for scoped entities (e.g., Kanban ↔ Linear/GitHub Issues) |
| **Primary competitive moat** | Feature parity with Office, Linear, or GitHub | Execution, cross-canvas lineage, and multi-model governance | Durable, provenance-tracked artifacts tied to governed sandbox execution and scheduled workflows |

## Five-layer architecture mapped to six pillars & repo gaps

Each layer exposes one governed contract to the layer above it. Governance operates cross-cuttingly across all layers rather than as an isolated subsystem.

| Architecture layer | Connected pillars | Existing in `eve` repo | Audit gaps to close | Core architectural contract |
| --- | --- | --- | --- | --- |
| **Experience** | Pillar 6 (Frictionless interaction) | Split chat + canvas (`app/_components/session-chat-page.tsx`, `components/canvas/canvas-host.tsx`), 6 canvas kinds, `/library`, `/templates`, `cmdk` installed, `PromptQueue`, `100,000`-char composer (`lib/chat/limits.ts`) | Multi-canvas tabs/split-view, global `Cmd/Ctrl+K` palette, composer attachment tray & `@`-mentions, inline claim citations, jobs/schedules UI | Two-level progressive disclosure; URL-addressable tabs; inline claim citations |
| **Intelligence** | Pillar 2 (Contextual AI), Pillar 5 (Agentic workflows) | `eve@1.30.0` durable sessions, `agent/instructions.md`, `agent/tools/vfs_*.ts`, `agent/tools/browser_*.ts`, `agent/subagents/pmbok-specialist/`, native `eve__search`/`eve__tool` | Single-vs-multi-agent routing guardrails, context budget packing, hybrid retrieval pipeline, per-model cost reconciliation | Deterministic workflows first; context-boundary subagents; token/cost metering |
| **Workspace** | Pillar 1 (Universal workspace), Pillar 4 (Universal artifact system) | `workspace_artifact`, `workspace_artifact_version`, `workspace_folder` (`lib/db/schema.ts`, `0007_workspace_filesystem.sql`), Files library, `@tiptap/pm` + `tiptapJson` | `workspace`/project entity, 4-store memory separation, `artifact_lineage_edge` DAG + trigger, per-version provenance & `inputs_hash`, semantic canvas diffs | Chat-independent POSIX artifacts; W3C PROV-inspired DAG with staleness hashes |
| **Execution** | Pillar 3 (Execution & automation), Pillar 5 (Agentic workflows) | Split `docker`, `vercel-sandbox`, `mxc`, `hyperv` (`agent/sandbox.ts`, `agent/tools/bash.ts`, `lib/mxc/client.ts`, `user_sandbox_preference`), `eve@1.30.0` | Unified `SandboxProvider` interface, credential broker, deny-by-default egress proxy, durable run state UI, HITL approval gates | Brain outside the sandbox; checkpointed steps; idempotent external side effects |
| **Governance** | Cross-cutting (all pillars) | Better Auth sessions, `userId`-scoped queries, tags, versioning, SSRF checks (`lib/canvas/browser-url.ts`), URL/image sanitization, `ask_question` HITL, Sentry | Tamper-evident hash-chained audit log, host-side credential broker, egress allow-list, OAuth 2.1 / RFC 9728 MCP gateway | Deny-by-default egress; proxy-injected secrets; hash-chained decision receipts |

## Repository-specific reality checks

Before writing phase code, preserve these verified facts about `eve-chat-template`:

- **Tool Search is already built into `eve@1.30.0`**: Connection tools are deferred behind `eve__search` and `eve__tool`, so no custom discovery layer is needed for MCP connections — only discipline to keep local workspace/canvas tool schemas lean past ~15 tools.
- **Chat transport uses `useEveAgent` + `prepareSend`, not `useChat` `experimental_attachments`**: Composer attachments travel through `eve`'s durable session protocol. Vercel's **4.5 MB** serverless request/response body cap still applies to `/api/library/import` and chat API routes, making direct presigned uploads mandatory in Phase 1.
- **Object storage is not yet provisioned**: `package.json` includes Neon Postgres and Upstash Redis, with no `@vercel/blob` or S3 SDK yet. Phase 1 requires selecting and provisioning an object store (e.g., Vercel Blob vs. S3/R2) before presigned uploads ship.
- **Document storage is ready for ProseMirror-canonical diffs**: `@tiptap/pm` is already installed in `package.json` and `DocumentCanvasContent` (`lib/canvas/types.ts`) already includes optional `tiptapJson` alongside `markdown`. Promoting `tiptapJson` + `schema_version` to canonical (keeping `markdown` synchronized for LLM reads/exports) unlocks step-level attribution diffs without a rewrite.
- **External connections layer**: `@vercel/connect` (`^2.10.0`) already backs Linear, Notion, Sentry, Atlassian, and Shortcut. The Phase 2 MCP gateway policy/allow-list/audit layer wraps and governs those connections rather than replacing Vercel Connect.

## Cross-cutting interaction & state contracts

To prevent the six canvas kinds and background workflows from inventing divergent UX:

- **Universal interaction contract** (detailed in [Phase 1](./phase-1-composer-artifacts-and-ux-shell.md)): shared verbs across `document`, `sheet`, `slides`, `board`, `media`, and `browser` — `open / close / switch / compare`, `save / version / restore / publish`, `reference / cite / attach`, `undo / redo / inspect changes`, `delegate to eve`, and `review / approve consequential actions`.
- **Shared system state vocabulary** (spans [Phase 1](./phase-1-composer-artifacts-and-ux-shell.md) and [Phase 2](./phase-2-durability-and-external-connectors.md)): one typed union rendered consistently across composer chips, chat status indicators, `CanvasHost`, and the Jobs drawer — `"thinking" | "retrieving_evidence" | "executing_tool" | "waiting_approval" | "processing_attachment" | "saving_artifact" | "recovering_error" | "finished"`.

## Phased implementation roadmap (v2.2)

Sequence engineering to lock down data integrity, lineage, and execution security **before** expanding UX polish, connectors, or multi-agent autonomy. Phase 0 is split into **0a (Data & lineage)** and **0b (Sandbox & audit governance)** so Phase 1 UI work can start immediately once 0a merges.

| Phase | Document | Target scope | Migrations | Primary deliverables | Depends on | Exit criteria / verification gate | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Phase 0a** | [phase-0-foundation-and-governance.md](./phase-0-foundation-and-governance.md) | Data model & lineage (unblocks Phase 1) | `0008_universal_workspaces.sql`, `0009_artifact_lineage_and_provenance.sql` | `workspace` entity (instructions, bindings, memory toggles, 4-store separation); immutable `workspace_artifact_version` hashes vs. mutable `workspace_artifact.is_stale`; `artifact_lineage_edge` (`CHECK` constraint + advisory-locked DAG trigger) | — | `CHECK` + concurrent two-tx cycle insertion rejected; immutable version rows verified; TS/SQL `inputs_hash` parity tests pass | Completed |
| **Phase 0b** | [phase-0-foundation-and-governance.md](./phase-0-foundation-and-governance.md) | Sandbox security & audit governance (gates Phase 2) | `0010_execution_audit_log.sql` | Unified `SandboxProvider`, credential broker, deny-by-default egress proxy, `ALLOW_MXC_EXPERIMENTAL_MICROVM` policy flag (default `false`), `execution_audit_log` + `audit_chain_head` + `audit_chain_anchor` (RFC 3161 TSA deferred to Phase 2/3) | Phase 0a | Serialized `chain_seq` + anchor verifier detects tampering; mandatory Linux (`vercel-sandbox`) secret/egress smoke test + capability-gated Windows (`hyperv`) test | Completed |
| **Phase 1** | [phase-1-composer-artifacts-and-ux-shell.md](./phase-1-composer-artifacts-and-ux-shell.md) | Daily productivity loop | `0011_attachments_and_chunks.sql` | Direct presigned uploads (>4.5 MB safe); parser challenge set + structure-aware PDF/XLSX/PPTX/DOCX parsing + hybrid retrieval; baseline per-model LLM + embedding telemetry; composer `@`-mentions & truncation-safe chips; inline claim citations + Sources sidebar; `document` & `sheet` semantic diffs (other kinds staged); Universal Interaction Contract & shared state vocabulary; tabs/split-view + `Cmd/Ctrl+K` + `/workspaces` shell | Phase 0a | Technical: challenge set passed; 50 MB PDF/XLSX upload → grounded chat popovers → `document`/`sheet` diff & rollback → `Cmd/Ctrl+K`; baseline per-model LLM/embedding metrics emitted. Trust/UX: zero lost confirmed edits, attempted vs. completed clarity, task time, nav transitions, context switches, recovery time, manual intervention %, first-pass success rate | Completed |
| **Phase 2** | [phase-2-durability-and-external-connectors.md](./phase-2-durability-and-external-connectors.md) | Pillar 3 & 5 operationalization | `0012_workspace_jobs_and_schedules.sql` | `eve@1.30.0` background jobs & schedules UI (pre-run contracts, shared state vocabulary, budget caps, HITL pause/approve/resume cards, Level-2 trace drawer, containment-tracked cancellation); central MCP gateway with OAuth 2.1 / RFC 9728 validation; read-first connectors + one-way publish/export; per-model gateway cost reconciliation & optional RFC 3161 anchor upgrade | Phases 0b & 1 | Technical: simulated mid-run crash resumes without re-billing completed LLM steps; interrupted external write uses `idempotency_key` with zero duplicates; denied MCP calls logged; HITL gate blocks irreversible writes; cancel confirms revocation & deletion (alerts on `failed`/`unknown`). Trust/UX: consequences previewed pre-approval, user override retained, recovery time & intervention rate tracked | Completed |
| **Phase 3** | [phase-3-staleness-sync-and-selective-scale.md](./phase-3-staleness-sync-and-selective-scale.md) | Compounding workspace intelligence | `0013_sync_watermarks_and_evals.sql` | Artifact-head staleness propagation badges (preserving immutable versions) & `disputes` human-resolution workflow; OpenLineage event export; narrowly scoped bidirectional sync (Kanban ↔ Linear/GitHub Issues) with echo filtering & watermark deltas; lean Tool Search discipline; context-boundary parallel subagents gated by `#evals/*` | Phases 0b, 1 & 2 | Technical: upstream sheet edit marks dependent deck head stale (historical versions unchanged, no auto-overwrite); 1,000 simulated sync mutations produce zero echo loops; missed-webhook watermark recovery test passes; concurrent `field_ownership` conflict test passes. Outcomes: multi-agent evals beat single-agent baseline (vs. Phase 1 baseline) on net cost, first-pass success rate, and manual intervention % | Completed |

## Related plans in this repository

- [phase-5-dynamic-intelligence-canvas.md](./phase-5-dynamic-intelligence-canvas.md) — Dynamic Workspace Intelligence Canvas built from typed Frictionless UI components (`Planned` — finalize and implement after Phase 4 completes).
- [docs/assessment-framework/README.md](../assessment-framework/README.md) — Multidimensional Assessment & Standards Compliance Framework (Phases 4A–4C, extending templates and universal workspace into an independent continuous assurance platform).
- [docs/composer-attachments/implementation-plan.md](../composer-attachments/implementation-plan.md) — original v1 draft for composer attachments (superseded/incorporated by Phase 1's presigned upload architecture).
- [docs/workspace-canvas/README.md](../workspace-canvas/README.md) — 6-kind canvas suite (completed Phases 1–6).
- [docs/workspace-library/README.md](../workspace-library/README.md) — Postgres virtual filesystem and sandbox transfer (completed Phases 1–4).
- [docs/chat-template-enhancements/README.md](../chat-template-enhancements/README.md) — templating engine, versioning, preview, and interactivity (completed Phases 1–4).

## How to execute this plan step by step

When starting a new session to implement any phase:

1. Read this `README.md` and only the single target phase file to keep context sharp.
2. Read the referenced `eve` docs under `node_modules/eve/docs/` before modifying `eve` internals (per `AGENTS.md`).
3. Ship each phase in small, verifiable slices (never one monolithic PR — Phase 0 splits into **0a** (`0a.1`–`0a.3`, which unblocks Phase 1 immediately) and **0b** (`0b.1`–`0b.3`, which gates Phase 2)):
   - `0a.1` Pure workspace/lineage domain contracts + deterministic tests (`lib/chat/workspace-context.ts`, `lib/canvas/lineage.ts`).
   - `0a.2` Manual idempotent SQL migrations `0008`–`0009` + `CHECK` + advisory-locked DAG trigger + `meta/_journal.json`.
   - `0a.3` Tenant-scoped workspace/lineage DB access, APIs, Server Actions, and `eve` tools (**unblocks Phase 1**).
   - `0b.1` Pure execution/policy/hash-chain contracts + deterministic tests (`lib/execution/{types,policy,hash-chain}.ts`).
   - `0b.2` Manual migration `0010` (`execution_audit_log`, `audit_chain_head`, `audit_chain_anchor`) + `meta/_journal.json`.
   - `0b.3` Unified `SandboxProvider` adapters, credential broker / egress proxy, and `eve` bash/sandbox wiring (**gates Phase 2**).
4. Update the **Status** column in this file when a phase is merged and verified.

## Repository invariants & verification checklist

### Hard invariants

- **Lowercase `eve`**: always write `eve` in lowercase in user-facing copy, docs, prompts, and comments (except exact external identifiers/env vars).
- **No root `"type": "module"`**: keep `"type": "module"` omitted from `package.json` — Vercel's `___next_launcher.cjs` requires CommonJS resolution for compiled `.next/server/app/.../page.js` routes.
- **Manual Drizzle migrations**: write `0008_*.sql`–`0013_*.sql` manually with `IF NOT EXISTS` DDL and append to `lib/db/migrations/meta/_journal.json`. Do **not** run `drizzle-kit generate` (pre-existing `0003`/`0004` snapshot collision).
- **Strict tenant scoping**: scope every query, route handler, Server Action, tool, retrieval chunk, and audit receipt by authenticated `userId` / `tenant_id`.
- **Next.js 16 PPR (`cacheComponents: true`)**: wrap any `usePathname()`, `useSearchParams()`, or request-time server read inside `<Suspense>`.
- **Safe `chat_event` persistence**: always persist events through the chunked/incremental helpers in `lib/chat/events.ts` and `lib/db/queries.ts` (never bulk-insert unbounded event arrays into Postgres).
- **No silent error masking**: never append `|| true` or `--silent` to tests, migrations, or build commands.
- **Local `.ts` extension convention**: pure modules under `lib/` tested by `node --test` use relative `.ts` imports so Node runs them directly with type-stripping.

### Verification commands

```powershell
# Unit tests
node --test lib/__tests__/*.test.ts

# Typecheck (Windows sandbox friendly)
.\node_modules\.bin\next.cmd typegen; if ($LASTEXITCODE -eq 0) { .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json }

# eve build check
.\node_modules\.bin\eve.cmd build

# Full Next.js build (run outside Windows sandbox if Turbopack hits os error 80)
pnpm build
```
