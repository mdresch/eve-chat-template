# Phase 1: 3-pane canvas shell, unified artifact schema & `eve` tools

**Goal:** Deliver the resizable 3-pane shell (`Sidebar` | `Chat` | `Canvas`), versioned Postgres storage for all six artifact kinds (`document`, `sheet`, `slides`, `board`, `media`, `browser`), an extensible **Canvas Kind Registry**, bidirectional `eve` tools, inline Artifact Cards in chat, and `canvasContext` wiring.

## 1. Pure TypeScript types (`lib/canvas/types.ts`)

Use relative `.ts` imports only (no `@/` aliases, no React) so `node --test` can execute tests directly.

```ts
export const WORKSPACE_ARTIFACT_KINDS = [
  "document",
  "sheet",
  "slides",
  "board",
  "media",
  "browser",
] as const;

export type WorkspaceArtifactKind = (typeof WORKSPACE_ARTIFACT_KINDS)[number];
export type WorkspaceArtifactAuthor = "user" | "eve";

export type DocumentCanvasContent = {
  readonly kind: "document";
  readonly markdown: string;
  readonly tiptapJson?: Record<string, unknown>;
};

export type SheetCellFormat = "text" | "number" | "currency" | "percent" | "date";

export type SheetColumnDef = {
  readonly key: string;
  readonly width?: number;
  readonly format?: SheetCellFormat;
};

export type SheetCellData = {
  readonly raw: string;
  readonly formula?: string;
  readonly style?: {
    readonly bold?: boolean;
    readonly italic?: boolean;
    readonly align?: "left" | "center" | "right";
  };
};

export type SheetTab = {
  readonly id: string;
  readonly name: string;
  readonly columns: readonly SheetColumnDef[];
  readonly cells: Readonly<Record<string, SheetCellData>>;
};

export type SheetCanvasContent = {
  readonly kind: "sheet";
  readonly sheets: readonly SheetTab[];
};

export type SlideLayout =
  | "title"
  | "content"
  | "two-column"
  | "metrics"
  | "table"
  | "quote";

export type SlideBlock =
  | { readonly id: string; readonly type: "text"; readonly markdown: string }
  | { readonly id: string; readonly type: "bullets"; readonly items: readonly string[] }
  | {
      readonly id: string;
      readonly type: "metrics";
      readonly items: readonly { readonly label: string; readonly value: string; readonly delta?: string }[];
    }
  | {
      readonly id: string;
      readonly type: "table";
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
    }
  | { readonly id: string; readonly type: "image"; readonly src: string; readonly alt?: string };

export type SlideItem = {
  readonly id: string;
  readonly layout: SlideLayout;
  readonly title: string;
  readonly subtitle?: string;
  readonly blocks: readonly SlideBlock[];
  readonly speakerNotes?: string;
};

export type SlidesCanvasContent = {
  readonly kind: "slides";
  readonly theme: { readonly id: "clean-light" | "executive-dark" | "accent-blue"; readonly font?: string };
  readonly slides: readonly SlideItem[];
};

export type BrowserCanvasContent = {
  readonly kind: "browser";
  readonly mode: "embed" | "remote" | "snapshot";
  readonly url: string;
  readonly title?: string;
  readonly history: readonly string[];
  readonly historyIndex: number;
  readonly viewport: "desktop" | "tablet" | "mobile";
  readonly html?: string;
  readonly sandboxId?: string;
  readonly snapshot?: {
    readonly capturedAt: string;
    readonly screenshotDataUrl?: string;
    readonly excerptMarkdown?: string;
    readonly consoleErrors?: readonly string[];
  };
};

export type BoardCanvasContent = {
  readonly kind: "board";
  readonly view: "kanban" | "table" | "timeline";
  readonly columns: readonly {
    readonly id: string;
    readonly title: string;
    readonly color?: string;
    readonly wipLimit?: number;
  }[];
  readonly items: readonly {
    readonly id: string;
    readonly columnId: string;
    readonly title: string;
    readonly description?: string;
    readonly owner?: string;
    readonly priority?: "low" | "medium" | "high" | "urgent";
    readonly tags?: readonly string[];
    readonly startDate?: string;
    readonly dueDate?: string;
    readonly riskLevel?: "low" | "medium" | "high";
    readonly dependencies?: readonly string[];
    readonly externalRef?: {
      readonly provider: "linear" | "shortcut" | "notion";
      readonly id: string;
      readonly url: string;
    };
  }[];
};

export type MediaAnnotation = {
  readonly id: string;
  readonly label: string;
  readonly note: string;
  readonly author: WorkspaceArtifactAuthor;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly pageNumber?: number;
  readonly createdAt: string;
};

export type MediaCanvasContent = {
  readonly kind: "media";
  readonly mode: "gallery" | "compare" | "pdf";
  readonly activeItemId: string | null;
  readonly compareItemId?: string | null;
  readonly items: readonly {
    readonly id: string;
    readonly mediaType: "image" | "pdf" | "video" | "audio";
    readonly title: string;
    readonly src: string;
    readonly caption?: string;
    readonly sourceUrl?: string;
    readonly capturedAt?: string;
    readonly sandboxId?: string;
    readonly annotations?: readonly MediaAnnotation[];
  }[];
};

export type WorkspaceArtifactContent =
  | DocumentCanvasContent
  | SheetCanvasContent
  | SlidesCanvasContent
  | BoardCanvasContent
  | MediaCanvasContent
  | BrowserCanvasContent;
```

Also export:
- `WorkspaceArtifactVersionDto` and `WorkspaceArtifactWithVersionsDto` (ISO timestamps, mirroring `lib/templates/types.ts`).
- `CanvasClientContextPayload` (`artifactId`, `kind`, `title`, `versionNumber`, optional `selection` — text snippet, `A1:D10` range, active slide index, or active browser URL/excerpt/console errors).
- `buildCanvasClientContext(payload)` helper producing a structured `clientContext` item compatible with `eve`.
- Runtime validation helper `isValidArtifactContent(content)` ensuring `content.kind` matches the parent artifact's `kind`.

## 2. Database schema & migration

### Drizzle schema (`lib/db/schema.ts`)
Add two tables mirroring `chat_template` / `chat_template_version`:

- **`workspace_artifact`** (`workspaceArtifact`):
  - `id`: `text` primary key
  - `chatId`: `text("chat_id").notNull().references(() => chat.id, { onDelete: "cascade" })`
  - `userId`: `text("user_id").notNull().references(() => user.id, { onDelete: "cascade" })`
  - `kind`: `text("kind", { enum: WORKSPACE_ARTIFACT_KINDS }).notNull()` *(kept as a `text` column validated at the app/Zod layer — no rigid Postgres `CREATE TYPE` enum — so future canvas kinds never require an enum migration)*
  - `title`: `text("title").notNull()`
  - `activeVersionId`: `text("active_version_id")`
  - `createdAt`, `updatedAt`: `timestamp().notNull().defaultNow()`
  - Indexes: `idx_workspace_artifact_chat_updated (chat_id, updated_at)`, `idx_workspace_artifact_user_updated (user_id, updated_at)`.

- **`workspace_artifact_version`** (`workspaceArtifactVersion`):
  - `id`: `text` primary key
  - `artifactId`: `text("artifact_id").notNull().references(() => workspaceArtifact.id, { onDelete: "cascade" })`
  - `versionNumber`: `integer("version_number").notNull()`
  - `author`: `text("author", { enum: ["user", "eve"] }).notNull().default("user")`
  - `content`: `jsonb("content").$type<WorkspaceArtifactContent>().notNull()`
  - `summary`: `text("summary")`
  - `createdAt`: `timestamp().notNull().defaultNow()`
  - Indexes: unique `idx_workspace_artifact_version_num (artifact_id, version_number)`, `idx_workspace_artifact_version_artifact (artifact_id)`.

### Manual migration (`lib/db/migrations/0006_workspace_artifacts.sql`)
Write idempotent `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` SQL and append entry `6` to `lib/db/migrations/meta/_journal.json`.

> **Important:** Do **not** run `drizzle-kit generate` — `0003_snapshot.json` and `0004_snapshot.json` have a pre-existing `prevId` collision. Apply the manual migration with `pnpm db:migrate` (or `.\node_modules\.bin\drizzle-kit.cmd migrate`).

## 3. Data access, API routes & Server Actions

- **`lib/db/artifacts.ts`**:
  - `isArtifactSchemaMissingError(error)` (mirrors `isTemplateSchemaMissingError` for graceful degradation before migration).
  - `listArtifactsByChat(userId, chatId)` — verifies chat ownership, returns artifacts with versions ordered descending by `versionNumber`.
  - `getArtifactWithVersions(userId, artifactId)`.
  - `createArtifact(userId, { chatId, kind, title, content, author, summary })` — inserts artifact + `v1` version inside a single flow and sets `activeVersionId`.
  - `saveWorkingArtifactVersion(userId, { artifactId, content, title?, summary? })` — updates the current `user`-authored working version in place during debounced autosave, or creates a new version if the active version was authored by `eve` (preserving `eve`'s checkpoint for rollback/diff).
  - `checkpointArtifactVersion(userId, { artifactId, content, author, summary })` — always appends a new immutable `versionNumber` and updates `activeVersionId`.
  - `restoreArtifactVersion(userId, { artifactId, versionId })` — sets `activeVersionId` to a prior version (non-destructive rollback).
  - `renameArtifact(userId, { artifactId, title })` and `deleteArtifact(userId, artifactId)`.
- **`app/api/chats/[id]/artifacts/route.ts`**:
  - `GET`: authenticates viewer via `getServerViewer`, returns `{ artifacts }` (returns `[]` with `200` if schema is not migrated yet; `401`/`404` on auth/ownership failure).
- **`app/actions/artifacts.ts`**:
  - Zod-validated Server Actions calling `lib/db/artifacts.ts`: `createArtifactAction`, `saveWorkingArtifactAction`, `checkpointArtifactAction`, `renameArtifactAction`, `restoreArtifactVersionAction`, `deleteArtifactAction`.

## 4. Resizable 3-pane shell (`components/canvas/canvas-host.tsx` & `SessionChatPage`)

- Create **`components/canvas/registry.ts`** (extensible **Canvas Kind Registry**):
  - Maps each `WorkspaceArtifactKind` (`document`, `sheet`, `slides`, `board`, `media`, `browser`) to `{ label, icon, createDefaultContent(), EditorComponent }` where `EditorComponent` is wrapped in `next/dynamic(..., { ssr: false })`.
  - Adding a future kind (e.g. `code`, `diagram`) only requires extending the union and registering one entry here.
- Create **`components/canvas/canvas-host.tsx`**:
  - Renders the right-hand canvas container:
    - **Tab strip**: one tab per chat artifact with registry icon (`FileText`, `Table`, `Presentation`, `Kanban`, `Images`, `Globe`), `+ New` dropdown (`Document`, `Sheet`, `Slides`, `Board`, `Media`, `Browser`), focus/expand toggle (`100%` width), and close button.
    - **Artifact header**: inline editable title, autosave status indicator (*Saving…* / *Saved* / *Unsaved*), **Version History** drawer button, **Export** menu (delegated to active kind editor), and **Ask eve** shortcut.
    - **Lazy editor host**: mounts the active editor via `next/dynamic(..., { ssr: false })` — placeholder panels in Phase 1, real editors in Phases 2–4.
    - **Version history drawer**: lists versions with `author` badge (`eve` / `You`), `summary`, timestamp, and one-click **Restore**.
- Extend **`app/_components/session-chat-page.tsx`**:
  - Fetch `/api/chats/[id]/artifacts` on chat load (non-blocking, PPR-safe).
  - Track `canvasOpen`, `activeArtifactId`, `canvasSplitPct` (persisted in `localStorage`, clamped `35–65%`, drag handle between Chat and Canvas).
  - Auto-collapse desktop sidebar via `ChatShellContext` when opening the canvas on viewports `< 1280px`.
  - On `< 1024px`, render a segmented `Chat | Canvas` header toggle so only one pane occupies the viewport at a time.

## 5. Bidirectional `eve` integration

### Agent tools (`agent/tools/canvas.ts`)
Register three `defineTool` tools (following [run_template.ts](../../agent/tools/run_template.ts)):
- **`canvas_create_artifact`**: `{ chatId?, kind, title, content, summary? }` → creates artifact + `v1` (`author: "eve"`), returns `{ artifactId, versionNumber, kind, title, summary }`.
- **`canvas_update_artifact`**: `{ artifactId, summary, content?, patch? }` → creates a new `eve`-authored version, returns `{ artifactId, versionNumber, kind, title, summary }`. Supports structured kind-specific `patch` payloads in Phases 3–4.
- **`canvas_read_artifact`**: `{ artifactId }` → returns the current active version's `content`, `versionNumber`, `title`, and `updatedAt` so `eve` sees the user's latest manual edits before rewriting.

> Before editing `agent/` code, check `node_modules/eve/dist/docs/public/` per `AGENTS.md` to confirm `defineTool` context access to session/chat metadata.

### Stream sync & inline Artifact Cards
- **`app/_components/agent-chat.tsx`**:
  - Pass `canvasContext` into `clientContext` on `agent.send(...)` whenever a canvas artifact is open.
  - Detect `action.result` events for `canvas_create_artifact` and `canvas_update_artifact` and notify `SessionChatPage` to refresh artifacts and open/focus the updated artifact tab.
- **`components/chat/message.tsx`**:
  - Render compact clickable **Artifact Cards** for `canvas_create_artifact` / `canvas_update_artifact` tool parts (kind icon, title, `vN` badge, summary, **"Open in Canvas"** button) instead of dumping raw JSON payloads.

## 6. Verification

- Create `lib/__tests__/canvas-types.test.ts` testing:
  - `isValidArtifactContent` across all 6 kinds and malformed payloads.
  - `buildCanvasClientContext` serialization and selection truncation bounds.
- Run:
  - `node --test lib/__tests__/*.test.ts`
  - `.\node_modules\.bin\next.cmd typegen; if ($LASTEXITCODE -eq 0) { .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json }`
- Manually verify on `/chat/[id]`: create each placeholder artifact kind, resize the split pane, collapse sidebar below `1280px`, toggle mobile `Chat | Canvas`, verify inline Artifact Card opens the right tab, and confirm no PPR `<Suspense>` errors occur.
