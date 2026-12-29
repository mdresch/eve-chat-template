# Phase 2: template storage, versioning, preview mode & docs generation

Covers enhancements:
- **Markdown support** (full `Streamdown` rendering in template previews and documentation)
- **Version control** (draft/published/archived versions, rollback, A/B traffic split)
- **Preview mode** (live split-pane editor with sample JSON inputs and diagnostics)
- **Documentation generation** (AST-driven Markdown reference for published templates)

Depends on [Phase 1](./phase-1-templating-engine.md).

## Goals

Persist user-owned chat templates with immutable version history in Neon Postgres via Drizzle, provide a live preview and version-management UI at `/templates`, and auto-generate Markdown documentation directly from each template's AST and parameter schema.

## Database schema (`lib/db/schema.ts`)

Add two tables scoped by `userId` (following existing patterns in [schema.ts](../../lib/db/schema.ts)):

### `chat_template`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text` PK | UUID |
| `user_id` | `text` FK → `user.id` (cascade) | Owner |
| `slug` | `text` not null | Unique per `(user_id, slug)` |
| `name` | `text` not null | Display title |
| `description` | `text` | Short summary |
| `category` | `text` | Grouping label (e.g., `engineering`, `planning`) |
| `active_version_id` | `text` nullable | Points to the currently served published version |
| `experiment_version_id` | `text` nullable | Optional A/B variant version |
| `experiment_traffic_pct` | `integer` default `0` | `0..100` percentage routed to experiment version |
| `created_at` | `timestamp` default `now()` | |
| `updated_at` | `timestamp` default `now()` | |

Indexes:
- Unique index on `(user_id, slug)`.
- Index on `(user_id, updated_at)`.

### `chat_template_version`
| Column | Type | Notes |
| --- | --- | --- |
| `id` | `text` PK | UUID |
| `template_id` | `text` FK → `chat_template.id` (cascade) | Parent template |
| `version_number` | `integer` not null | Monotonic per template (`1, 2, 3...`) |
| `status` | `text` enum (`draft`, `published`, `archived`) | Lifecycle state |
| `body` | `text` not null | Template source (Markdown + template syntax) |
| `parameters_schema` | `jsonb` | Typed parameter definitions (`name`, `type`, `label`, `required`, `default`, `description`, `options`) |
| `tool_calls` | `jsonb` | Optional parameterized tool call specs (`{ toolName, argsTemplate }[]`) |
| `hints` | `jsonb` | Optional contextual help strings & follow-up suggestion prompts |
| `changelog` | `text` | Optional note describing what changed |
| `created_at` | `timestamp` default `now()` | |

Indexes:
- Unique index on `(template_id, version_number)`.

Migration workflow:
```bash
pnpm db:generate
pnpm db:migrate
```

## Data layer & server actions

### `lib/db/templates.ts`
- `listTemplatesByUser(userId)` — returns template summaries with active version metadata.
- `getTemplateWithVersions(templateId, userId)` — returns template + ordered version history (enforcing `userId`).
- `createTemplate(userId, input)` — creates template + initial draft version `v1`.
- `createTemplateVersion(userId, templateId, input)` — appends next monotonic `version_number`.
- `publishTemplateVersion(userId, templateId, versionId)` — validates template via `parseTemplate` / `renderTemplate(..., { mode: "strict" })`, marks version `published`, and updates `active_version_id`.
- `rollbackTemplateVersion(userId, templateId, versionId)` — sets `active_version_id` to an existing `published` version.
- `updateTemplateExperiment(userId, templateId, { experimentVersionId, experimentTrafficPct })` — configures optional A/B variant split (`0..100`).
- `deleteTemplate(userId, templateId)` — deletes user-owned template and cascades versions.

### `app/actions/templates.ts`
- Server Actions wrapping `lib/db/templates.ts`, authenticated via `getServerViewer()` and validated with `zod`.
- Reject publishing a version with `error`-severity syntax or cycle diagnostics.

## Template studio & preview mode

### `app/(chat)/templates/page.tsx` & `components/templates/template-studio.tsx`
Split-pane authoring UI inside the existing `(chat)` shell layout:

- **Left pane (editor)**:
  - Metadata fields (`name`, `slug`, `category`, `description`, `changelog`).
  - Template body editor (Markdown + `{{...}}` syntax).
  - Visual parameter schema builder (name, type, required, default, description, options).
  - Optional `toolCalls` and `hints` JSON/form editors.
- **Right pane (live preview)**:
  - Editable sample JSON context seeded with realistic defaults (`user.name`, `chat.title`, `tool_result.summary`, `params.*`).
  - Live `renderTemplate(body, sampleContext, { mode: "lenient", partials })` rendered through the existing [markdown.tsx](../../components/chat/markdown.tsx) `Markdown` component so code blocks, math, Mermaid, and CJK match chat output 1:1.
  - Inline diagnostics bar showing line, column, severity, and code for missing variables, unknown filters/partials, or syntax issues.
- **Version history drawer**:
  - Lists all versions with status badges (`draft`, `published`, `archived`, `active`, `experiment`).
  - Side-by-side text diff between the selected version and the active version.
  - One-click **Publish**, **Rollback**, and **A/B Split** controls.

### Navigation link
- Add a `/templates` link in [sidebar.tsx](../../components/chat/sidebar.tsx) alongside the existing chat/settings navigation.

## Documentation generator

### `lib/templates/docs.ts` (pure TS)
Walks published templates and calls `parseTemplate(version.body)` from Phase 1 to produce a structured Markdown document containing:
- Template name, `slug`, category, active version number, and description.
- Parameter table (name, type, required, default, description) reconciling `parametersSchema` with AST `referencedVariables` (flagging any undocumented variables).
- Built-in/custom partials referenced (`referencedPartials`).
- Declared tool calls (`toolName`, argument template keys).
- Example rendered snippet using parameter defaults or sample values.

### `app/api/templates/docs/route.ts`
- Authenticated `GET /api/templates/docs` endpoint (checks `getServerViewer()`).
- Returns generated Markdown (`text/markdown; charset=utf-8`) or JSON (`?format=json`) for the signed-in user's published templates.
- Wired to a **Copy Docs** / **Download `.md`** button in Template Studio.

## Tests & acceptance criteria

- Add `lib/__tests__/template-docs.test.ts` verifying parameter table generation, undocumented variable detection, and partial/tool-call listing.
- All template queries and mutations enforce `userId` ownership.
- Live preview renders Markdown via `Markdown` (`Streamdown`) with real-time diagnostics.
- Publishing rejects syntax errors and partial cycles; rollback switches `active_version_id` without mutating historical versions.
- `node --test lib/__tests__/*.test.ts`, `next typegen && tsgo --noEmit`, and `pnpm build` pass.
