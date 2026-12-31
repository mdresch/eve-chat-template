# Phase 3 — Artifact lineage, provenance, and cross-canvas orchestration

> **Migration required:** `lib/db/migrations/0009_artifact_lineage_and_provenance.sql` (manual idempotent SQL + append to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** [Phase 1 — Unified attachments](./phase-1-unified-attachments.md) and [Phase 2 — Persistent workspaces](./phase-2-persistent-workspaces-and-memory.md).

## Objective

Turn the 6 independent canvas kinds (`document`, `sheet`, `slides`, `board`, `media`, `browser`) into a **connected, traceable artifact graph** supporting workflows like:

```text
Requirements Doc ──derived_from──▶ Architecture Plan ──implements──▶ Kanban Board
       │                                  │                                │
       └──────cites──────▶ Browser Clip   └──verifies──▶ Test Sheet   ──published_to──▶ Linear / Notion / Shortcut
```

Every generated or transformed output stays linked to its originating evidence, chat turn, and external publish URL.

## Database schema (`0009_artifact_lineage_and_provenance.sql`)

### `workspace_artifact_link`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `workspace_id` | `text FK -> workspace.id ON DELETE SET NULL` | Optional workspace scope |
| `source_artifact_id` | `text NOT NULL FK -> workspace_artifact.id ON DELETE CASCADE` | Origin artifact (or published artifact) |
| `target_artifact_id` | `text FK -> workspace_artifact.id ON DELETE CASCADE` | Nullable when `relation = "published_to"` (external URL) |
| `relation` | `text NOT NULL` | `"derived_from" \| "cites" \| "implements" \| "supersedes" \| "verifies" \| "published_to"` |
| `external_url` | `text` | Validated `https://` URL for external targets (Notion, Linear, Shortcut, GitHub, Jira) |
| `external_system` | `text` | e.g. `"notion" \| "linear" \| "shortcut" \| "github" \| "atlassian"` |
| `note` | `text` | Short explanation of relationship |
| `source_version_number` | `integer` | Snapshot version at link time |
| `created_by` | `text NOT NULL DEFAULT 'user'` | `"user" \| "eve"` |
| `created_at` | `timestamp NOT NULL DEFAULT now()` | Timestamp |

Indexes:

- `index (user_id, source_artifact_id)`
- `index (user_id, target_artifact_id)`
- `index (user_id, workspace_id)`
- Partial/composite uniqueness check in app layer (avoiding duplicate `(source, target, relation)` or `(source, external_url, relation)` edges).

### Provenance columns on `workspace_artifact_version`

- `ALTER TABLE workspace_artifact_version ADD COLUMN IF NOT EXISTS source_chat_id text REFERENCES chat(id) ON DELETE SET NULL;`
- `ALTER TABLE workspace_artifact_version ADD COLUMN IF NOT EXISTS source_turn_id text;`
- `ALTER TABLE workspace_artifact_version ADD COLUMN IF NOT EXISTS source_tool_call_id text;`

## Pure graph & validation helpers

Create `lib/canvas/lineage.ts` (zero DB/React imports):

- `ARTIFACT_LINK_RELATIONS` constant & type guard.
- `validateArtifactLinkInput(input)` — rejects self-links (`source === target`), requires `targetArtifactId` for internal relations, requires safe `https://` `externalUrl` via `isSafeExternalUrl` (`lib/chat/safe-links.ts`) for `published_to`.
- `wouldCreateLineageCycle(edges, sourceId, targetId)` — 3-color DFS guarding DAG-only relations (`derived_from`, `supersedes`).
- `buildLineageNeighborhood(artifactId, edges, maxDepth = 3)` — returns structured `{ upstream, downstream, external }` lists with cycle protection for UI and `eve` tools.

## Data access & API

- `lib/db/lineage.ts`:
  - `createArtifactLink`, `deleteArtifactLink`, `listLinksForArtifact`, `getArtifactLineageGraph`
  - Auto-record provenance (`source_chat_id`, `source_turn_id`, `source_tool_call_id`) inside `checkpointArtifactVersion` and `createArtifact` when called from `eve` tools.
- `app/api/artifacts/[id]/lineage/route.ts` (`GET`, `POST`, `DELETE`) — scoped strictly by `viewer.id`.

## `eve` cross-canvas tools

Add under `agent/tools/`:

1. `canvas_link_artifacts.ts` — create a typed edge between two artifacts or attach a `published_to` external link (Notion/Linear/Shortcut/GitHub).
2. `canvas_get_lineage.ts` — return upstream sources, downstream derivatives, and external publish targets for any artifact (with optional depth 1–3).
3. `canvas_transform_artifact.ts` — structured helper that records a `derived_from` link when transforming one artifact into another (e.g. `document` → `slides`, `document` → `board`, `sheet` → `slides`, `board` → `document`).

Update existing tools (`canvas_create_artifact.ts`, `canvas_update_artifact.ts`) to:

- Accept optional `derivedFromArtifactIds?: string[]` so `eve` links generated outputs automatically in a single call.
- Pass `turn.id` and `call.id` into `workspace_artifact_version` provenance fields.

## Experience Layer

1. **Lineage & Sources drawer** (`components/canvas/lineage-drawer.tsx`):
   - Trigger button inside `CanvasHost` header showing link count pill.
   - Three compact sections: **Upstream sources**, **Derived outputs**, and **External targets** (clickable `https://` links with system icon).
   - Clicking an internal node opens it in a new `CanvasHost` tab.
   - Version history entries show which chat/turn produced that version (when `source_chat_id` is set).
2. **Drag-and-drop between canvases & chat**:
   - Drag any artifact tab from `CanvasHost` or row from `/library` directly onto `ChatComposer` to attach it via Phase 1's `ComposerAttachment` handler.
3. **One-click cross-canvas actions**:
   - Wire existing helpers (`lib/canvas/artifact-diff.ts` clip-to-doc, table-to-sheet, slides-to-memo) to automatically create `derived_from` edges so lineage works for both manual UI actions and `eve` tool calls.

## Security & invariants

- Verify both `source_artifact_id` and `target_artifact_id` belong to `viewer.id` before creating any edge.
- Validate all `external_url` values with `isSafeExternalUrl` (no `javascript:`, `data:`, or `http://`).
- Bound `buildLineageNeighborhood` traversal depth (default `3`, max `5`) and node count (max `100`) to prevent runaway queries or prompt bloat.

## Tests & verification

- Add `lib/__tests__/artifact-lineage.test.ts` covering:
  - Self-link rejection and `published_to` URL validation
  - Cycle detection for `derived_from` and `supersedes`
  - Upstream / downstream / external neighborhood traversal with maxDepth cap
- End-to-end verification scenario:
  - Prompt `eve`: *"Review the project requirements and implementation plan, list inconsistencies, and create a Kanban board containing corrective actions."*
  - Confirm `eve` reads both attached docs, creates a comparison memo and a `board` artifact, and records `derived_from` edges visible in the **Lineage & Sources** drawer.
- Run:
  ```bash
  node --test lib/__tests__/*.test.ts
  .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json
  ```
