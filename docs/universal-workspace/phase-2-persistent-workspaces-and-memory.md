# Phase 2 — Persistent workspaces, scoped memory, and unified navigation

> **Migration required:** `lib/db/migrations/0008_universal_workspaces.sql` (manual idempotent SQL + append to `lib/db/migrations/meta/_journal.json`).
>
> **Depends on:** [Phase 1 — Unified attachments](./phase-1-unified-attachments.md).

## Objective

Promote the app from isolated chats + a flat `/library` into **persistent workspaces/projects** where chats, a Library folder root, pinned artifacts, project instructions/memory, default connections, and sandbox settings all live together — paired with a **multi-tab `CanvasHost`** and a **global `Cmd/Ctrl+K` command palette** (reusing the already-installed `cmdk` package).

## Database schema (`0008_universal_workspaces.sql`)

Add two new tables and nullable foreign keys on existing tables (zero breaking changes to existing chats or artifacts):

### `workspace`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `slug` | `text NOT NULL` | URL-safe, unique per user |
| `name` | `text NOT NULL` | Display title |
| `description` | `text` | Optional summary |
| `root_folder_path` | `text NOT NULL DEFAULT '/'` | Default Library folder (e.g. `/projects/apollo`) |
| `instructions` | `text` | Workspace-scoped system addendum injected on every turn |
| `default_connections` | `jsonb` | `EnabledConnections` override (defaults to user choice) |
| `default_sandbox` | `text` | Optional `SANDBOX_PROVIDER_VALUES` override |
| `pinned_artifact_ids` | `jsonb NOT NULL DEFAULT '[]'` | Ordered list of key artifacts auto-surfaced in context |
| `archived_at` | `timestamp` | Soft archive support |
| `created_at` / `updated_at` | `timestamp NOT NULL DEFAULT now()` | Audit timestamps |

Indexes: `unique (user_id, slug)`, `index (user_id, updated_at)`.

### `workspace_memory_item`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text PK` | UUID |
| `workspace_id` | `text NOT NULL FK -> workspace.id ON DELETE CASCADE` | Parent workspace |
| `user_id` | `text NOT NULL FK -> user.id ON DELETE CASCADE` | Tenant owner |
| `kind` | `text NOT NULL` | `"fact" \| "decision" \| "constraint" \| "glossary" \| "preference"` |
| `key` | `text NOT NULL` | Stable dedupe key within workspace (e.g. `target_release`) |
| `value` | `text NOT NULL` | Concise statement (capped in app layer, e.g. 2,000 chars) |
| `source_chat_id` | `text FK -> chat.id ON DELETE SET NULL` | Provenance chat |
| `source_artifact_id` | `text FK -> workspace_artifact.id ON DELETE SET NULL` | Provenance artifact |
| `created_at` / `updated_at` | `timestamp NOT NULL DEFAULT now()` | Audit timestamps |

Indexes: `unique (workspace_id, key)`, `index (workspace_id, kind)`.

### Nullable linkage on existing tables

- `ALTER TABLE chat ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES workspace(id) ON DELETE SET NULL;`
- `ALTER TABLE workspace_artifact ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES workspace(id) ON DELETE SET NULL;`
- Add indexes `idx_chat_workspace_updated` and `idx_workspace_artifact_workspace_updated`.

Existing rows remain valid with `workspace_id = NULL` (displayed as **Personal / Unscoped**).

## Pure domain helpers

Create `lib/chat/workspace-context.ts`:

- `slugifyWorkspaceName(name: string): string`
- `buildWorkspaceClientContext(input): string | null` emitting `[workspace_context]\n{...}` containing:
  - `workspaceId`, `slug`, `name`, `rootFolderPath`
  - Bounded `instructions` (e.g. max `4_000` chars)
  - Pinned artifact handles (`id`, `kind`, `title`, `fullPath`)
  - Bounded `memory` items (sorted by recency/importance, capped at e.g. `4_000` chars total)
- `selectMemoryItemsForBudget(items, maxChars)` — deterministic truncation keeping decisions & constraints first.

## Data access, API routes, and Server Actions

- `lib/db/workspaces.ts`:
  - `listWorkspacesByUser`, `getWorkspaceBySlug`, `getWorkspaceById`, `createWorkspace`, `updateWorkspace`, `archiveWorkspace`
  - `listWorkspaceMemory`, `upsertWorkspaceMemoryItem`, `deleteWorkspaceMemoryItem`
  - `assignChatToWorkspace`, `assignArtifactToWorkspace`
  - Every function verifies `userId` ownership.
- `app/api/workspaces/route.ts` (`GET`, `POST`)
- `app/api/workspaces/[slug]/route.ts` (`GET`, `PATCH`, `DELETE`)
- `app/api/workspaces/[slug]/memory/route.ts` (`GET`, `POST`, `DELETE`)
- `app/actions/workspaces.ts` — typed Server Actions for UI mutations with revalidation.

## `eve` tools (Intelligence Layer)

Add three concise tools under `agent/tools/`:

1. `workspace_get_context.ts` — returns active workspace metadata, pinned artifact paths, and memory items.
2. `workspace_remember.ts` — upserts a structured `fact`, `decision`, `constraint`, `glossary`, or `preference` item with `key`, `value`, and optional `sourceArtifactId` / `sourceChatId`.
3. `workspace_list_memory.ts` — filters memory by `kind` or keyword query.

Update `prepareSend` in `app/_components/agent-chat.tsx` to prepend `[workspace_context]` whenever the active chat belongs to a workspace, and apply the workspace's `default_connections` and `default_sandbox` when starting a new chat in that workspace.

## Experience Layer

1. **Workspace switcher in sidebar** (`components/chat/sidebar.tsx`, wrapped in `<Suspense>` for PPR):
   - Filter sidebar chats by active workspace (`All`, `Unscoped`, or a specific workspace) plus `+ New workspace`.
2. **Workspace pages** (`app/(chat)/workspaces/page.tsx`, `app/(chat)/workspaces/[slug]/page.tsx`):
   - **Overview:** objective/instructions editor, pinned artifacts grid, scoped chats list, scoped Library browser (rooted at `root_folder_path`), memory items table, and defaults (connections + sandbox).
3. **Multi-tab `CanvasHost`** (`components/canvas/canvas-host.tsx`):
   - Maintain an ordered array of open artifact tabs per chat/workspace (persisted in `sessionStorage` keyed by workspace/chat ID).
   - Allow switching between open document, sheet, slides, board, media, and browser tabs without losing scroll/editor state, plus `+` and close-tab actions.
4. **Global command palette (`Cmd/Ctrl+K`)** (`components/workspace/command-palette.tsx`):
   - Built with existing `cmdk` dependency.
   - Single fuzzy search across: workspaces, recent chats, Library artifacts (by title & path), prompt templates, and quick actions (*New chat*, *New document/sheet/slides/board*, *Open Library*, *Open Settings*).

## Security & PPR checklist

- Every workspace route and memory mutation checks `viewer.id` ownership; `source_artifact_id` and `source_chat_id` must also belong to `viewer.id`.
- Escape/bound `instructions` and memory values before serializing into `[workspace_context]`.
- Keep all `usePathname()` / `useSearchParams()` readers inside `<Suspense>` boundaries (`cacheComponents: true`).

## Tests & verification

- Add `lib/__tests__/workspace-context.test.ts` covering slugification, memory priority/budget truncation, and `[workspace_context]` serialization.
- Verify:
  ```bash
  node --test lib/__tests__/*.test.ts
  .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json
  ```
- Manual smoke check: create workspace `apollo` rooted at `/projects/apollo`, pin an artifact, store a decision via `eve`, open a second chat in `apollo`, confirm `eve` recalls the decision and pinned artifact via `[workspace_context]`, and jump between artifacts using `Cmd/Ctrl+K`.
