# Phase 5 — Dynamic workspace intelligence canvas (Frictionless UI)

> **Status:** Finalized & Implemented (following completion of Phase 4A–4C).
>
> **Depends on:** Universal Workspace v2.2 Phases 0a–3 ([README](./README.md)) and the Multidimensional Assessment & Standards Compliance Framework Phases 4A–4C ([docs/assessment-framework/README.md](../assessment-framework/README.md)).

## Objective & Frictionless UI thesis

When a user selects a workspace (on `/` or `/workspaces/[slug]`), the first screen dynamically renders an executable **Intelligence Canvas** composed strictly from the live state stored in that workspace — replacing static boilerplate, empty tables, and menu-hunting with the exact Frictionless UI components that matter right now.

Instead of asking users to remember whether to visit `/library`, `/assessments`, `/jobs`, or `/templates`, the workspace cockpit surfaces the right controls in place:

- **Zero empty chrome:** components only materialize when their backing signal exists (or collapse into a quiet healthy bar when nothing is blocked).
- **Executable, not read-only:** every block binds to real tenant-owned entity IDs (`artifactId`, `assessmentRunId`, `jobId`, `memoryKey`, `templateId`, `proposalId`) so users act directly from the canvas.
- **Instant & deterministic first:** initial render uses zero LLM latency and zero layout shift under Next.js 16 PPR (`cacheComponents: true`).

---

## 1. Two-tier composition architecture

```mermaid
flowchart TB
  DB["Postgres workspace state\n(7 live signal sources)"] --> Snap["WorkspaceIntelligenceSnapshot\n(tenant-scoped server read)"]
  Snap --> Composer["Tier 1: Deterministic Composer ($0)\nlib/workspace/intelligence-canvas.ts"]
  Composer --> Registry["Typed Frictionless UI Registry\n(8 executable block types)"]
  EveNode["Tier 2 (optional): eve synthesis overlay\n(validated against same registry)"] -.-> Registry
  Registry --> Home["/ Home Intelligence Canvas\n(compact active-workspace mode)"]
  Registry --> WS["/workspaces/[slug]\n(full workspace cockpit)"]
```

1. **Tier 1 — Deterministic Workspace Canvas Composer (`lib/workspace/intelligence-canvas.ts`)**
   - Pure TypeScript function with relative `.ts` imports (directly testable via `node --test`).
   - Maps `WorkspaceIntelligenceSnapshot` → ordered `CanvasBlockSpec[]` at `$0` cost.
   - Enforces strict visual density caps: **at most 1 attention strip** (highest-priority blocker) plus **3–4 adaptive primary blocks** above the fold.
   - Runs strict ID grounding validation so no block can reference an entity missing from the viewer's snapshot.
2. **Tier 2 — Optional `eve` adaptive synthesis overlay**
   - Once Tier 1 renders, `eve` may emit structured briefing or synthesis blocks strictly constrained to the same typed **Frictionless UI Component Registry** schemas.
   - Arbitrary HTML, unvalidated URLs, and ungrounded entity IDs are rejected before rendering.

---

## 2. `WorkspaceIntelligenceSnapshot` (7 signal sources)

Server-side snapshot aggregated per authenticated `userId` + `workspaceId`:

| Signal source | Backing tables | Signals extracted |
| --- | --- | --- |
| **1. Workspace core & memory** | `workspace`, `workspace_memory_item` | Name, slug, `instructions_md`, 4-store counts (`semantic`, `procedural`, `episodic`, `constraints`), missing/stale keys |
| **2. Artifacts & lineage** | `workspace_artifact`, `artifact_lineage_edge` | Pinned & recent artifacts by kind (`document`, `sheet`, `slides`, `board`, `media`, `browser`), `is_stale = true` heads, unresolved `disputes` edges |
| **3. Multidimensional assessments** | `assessment_run`, `assessment_run_status`, `assessment_finding` | Latest verdict per subject, `blocked_mandatory_failure` / `unassessable_evidence_gap` counts, stale runs (`assessment_run_status.is_stale`), per-standard coverage by `conformance_mode` |
| **4. Template Agents** | `chat_template_version.agent_spec`, `template_agent_run` | Runs halted on `awaiting_human_input`, missing `context_contract` memory keys or Library folders, recent `v1 → v2` drift deltas |
| **5. Jobs, approvals & schedules** | `workspace_job` | Pending `waiting_approval` HITL items (with `actionDigest`), active schedules, recent failures |
| **6. Sync & evals** | `sync_subscription`, `agent_eval_run` | Degraded/errored sync watermarks, latest multi-agent vs. single-agent eval delta |
| **7. Continuous assurance (Phase 4C)** | `improvement_proposal`, `assessment_human_signal` | Pending proposals grouped by `failure_bucket` (`context_gap`, `template_gap`, `evidence_conflict`, `execution_gap`, `rubric_drift`), rubric drift alerts |

---

## 3. Typed Frictionless UI component registry (8 block types)

Each block follows **two-level progressive disclosure**: compact Level-1 summary on the canvas, full Level-2 inspection/action inside an existing dialog or drawer.

| Block type | Trigger condition | Rendered Frictionless UI component | Direct zero-menu action |
| --- | --- | --- | --- |
| `approval_gate_strip` | ≥1 `workspace_job` in `waiting_approval` | **Approval Gate Strip** | Inline **Approve** / **Reject** showing `actionDigest` and consequences |
| `compliance_blocker_card` | ≥1 assessment in `blocked_mandatory_failure` or `unassessable_evidence_gap` | **Compliance Gate Blocker Card** | Opens Level-2 `AssessmentScorecardDialog` or prompts missing evidence |
| `staleness_dispute_card` | ≥1 artifact with `is_stale = true` or unresolved `disputes` edge | **Consistency & Staleness Card** | Opens Semantic Diff or Phase 3 Dispute Resolution dialog directly |
| `context_gap_microform` | ≥1 `template_agent_run` halted on `awaiting_human_input` | **Context Gap Micro-Form** | Fill missing `workspace_memory_item` key or upload missing folder doc inline |
| `adaptive_work_products` | Pinned or active `document`, `sheet`, `slides`, or `board` artifacts | **Adaptive Work-Product Tiles** (board priority/risk pulse, sheet formula count, doc/deck preview + live `ArtifactScorecardPill`) | One-click open in `CanvasHost` or split-view |
| `standards_alignment_strip` | ≥1 completed `assessment_run` in workspace | **Standards Alignment Strip** (bars labeled strictly by `conformance_mode`: *Conformance / Readiness / Alignment*, never *"certified compliant"*) | Re-assess stale runs or inspect per-control findings |
| `improvement_queue_card` | *(Phase 4C)* ≥1 pending `improvement_proposal` | **Governed Improvement Queue Card** | Approve to memory, create draft v+1, promote to A/B experiment, or reject |
| `progressive_onboarding_canvas` | New / empty workspace (0 artifacts, 0 assessments, 0 pending blockers) | **Progressive Starter Canvas** | Drop initial files, pick a Template Agent, or capture workspace constraints — no empty tables |

---

## 4. Dual surface integration

### `/workspaces/[slug]` (Full workspace cockpit)
- Primary view renders the dynamic **Intelligence Canvas** composed by `composeWorkspaceCanvas(snapshot)`.
- Existing Governance, Raw Memory Explorer, Instructions editor, and Archive controls remain intact inside secondary tabs so the cockpit stays quiet and uncluttered.

### `/` Home Intelligence Canvas (`app/_components/home-chat-page.tsx`)
- When no workspace is selected: keep the existing starter canvas unchanged.
- When `activeWorkspaceId` is selected: replace static starter zones (`objective`, `evidence`, `alternatives`, `actions`) with a compact version of the live workspace canvas (max 1 attention strip + 3 adaptive blocks) paired with contextual intent chips wired directly into `ChatComposer`.

---

## 5. API & Next.js 16 PPR contract

- **`GET /api/workspaces/[slug]/canvas`**:
  - Strictly authenticated via `getServerViewer(setupStatus)` and scoped to `viewer.id`.
  - Returns `{ snapshot, layout: { attentionStrip, primaryBlocks, secondaryCount, generatedAt } }`.
  - Gracefully degrades when optional phase tables are not yet migrated (matching existing `is*SchemaMissingError` helpers).
- **PPR (`cacheComponents: true`)**:
  - Wrap request-time snapshot loading and `usePathname()`/`useSearchParams()` inside `<Suspense fallback={null}>` so outer shell chrome paints immediately with zero layout jump.

---

## 6. Hard invariants & security

- **Strict tenant scoping:** every snapshot query and inline mutation verifies `viewer.id` ownership.
- **Entity ID grounding:** the composer drops any block (especially Tier 2 `eve` blocks) referencing IDs absent from the snapshot.
- **Lowercase `eve`:** always write `eve` lowercase in user-facing copy, docs, prompts, and comments.
- **Visual restraint:** reuse existing Tailwind tokens (`background`, `foreground`, `muted`, `border`, `card`, `accent`) and `dashboard-chat-best-practices` rules — no nested cards, no decorative gradients, no marketing hero framing.
- **Non-certification attestation:** `standards_alignment_strip` and `compliance_blocker_card` strictly label results by `conformance_mode` and carry `NON_CERTIFICATION_NOTICE`. They must never display *"certified compliant"*.

---

## 7. Incremental implementation slices

1. **Slice 1 — Pure contracts & composer:** `lib/workspace/intelligence-canvas.ts` (`WorkspaceIntelligenceSnapshot`, 8-block discriminated union, `composeWorkspaceCanvas`, density cap, ID grounding guard) + `lib/__tests__/workspace-intelligence-canvas.test.ts`.
2. **Slice 2 — Snapshot aggregator & API:** `lib/db/workspace-canvas.ts` (parallel Neon reads reusing existing `lib/db/*` helpers) + `app/api/workspaces/[slug]/canvas/route.ts`.
3. **Slice 3 — Frictionless UI blocks & surfaces:** `components/workspace/intelligence-canvas.tsx` rendering all 8 typed blocks, wired into `/workspaces/[slug]` (primary cockpit) and `/` (`home-chat-page.tsx` when a workspace is active).
4. **Slice 4 — Optional `eve` synthesis overlay:** typed tool/output schema allowing `eve` to emit validated briefing blocks using the exact same registry.

---

## 8. Exit criteria & user-outcome metrics

### Technical gate
- Unit tests (`lib/__tests__/workspace-intelligence-canvas.test.ts`) verify:
  - Priority ordering (`approval_gate_strip` > `compliance_blocker_card` > `staleness_dispute_card` > `context_gap_microform` > adaptive blocks).
  - Density cap (≤1 attention strip, ≤4 primary blocks above the fold).
  - Empty workspace renders `progressive_onboarding_canvas` with zero empty tables.
  - Ungrounded / cross-tenant entity IDs are dropped.
  - Zero *"certified compliant"* strings emitted.
- `next typegen && tsgo --noEmit`, `eve build`, and `pnpm build` pass with zero errors.

### User-outcome metrics
- **Time to first meaningful action** after selecting a workspace.
- **Navigation-hop reduction** (actions executed directly on canvas vs. switching to `/library`, `/assessments`, `/jobs`, `/templates`).
- **Percentage of workspace visits with ≥1 actionable block resolved** in place.

---

## 9. Finalized architectural decisions

- **Pinning & layout memory:** keep composition purely deterministic from live workspace signals plus lightweight session-scoped block dismissal (`×`) — zero extra DB migration required.
- **Refresh cadence:** rely on explicit **Refresh** plus automatic re-fetch after any inline canvas mutation (approval, memory fill, proposal decision).
- **Tier 2 `eve` synthesis trigger:** strictly on-demand via the **"Synthesize briefing"** button wired into `ChatComposer` (zero unsolicited LLM spend on workspace click).
