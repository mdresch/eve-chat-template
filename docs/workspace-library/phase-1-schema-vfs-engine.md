# Phase 1: Schema, POSIX path engine & DB layer

**Goal:** Keep every artifact in Neon Postgres while giving it a real folder hierarchy and unique POSIX path per user, decoupled from chat deletion.

## 1. Drizzle schema updates (`lib/db/schema.ts`)

Add `workspaceFolder` and extend `workspaceArtifact` in [schema.ts](../../lib/db/schema.ts):

### New table: `workspace_folder`

```ts
export const workspaceFolder = pgTable(
  "workspace_folder",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Normalized absolute POSIX folder path without trailing slash (root is "/").
    path: text("path").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_workspace_folder_user_path").on(table.userId, table.path),
    index("idx_workspace_folder_user").on(table.userId),
  ],
);
```

### Extended table: `workspace_artifact`

- Make `chatId` nullable with `{ onDelete: "set null" }` so Library artifacts survive chat deletion and can be created directly in `/library`.
- Add:
  - `folderPath: text("folder_path").notNull().default("/")`
  - `fileName: text("file_name").notNull()`
  - `starred: boolean("starred").notNull().default(false)`
  - `tags: jsonb("tags").$type<string[]>().notNull().default(sql`'[]'::jsonb`)`
- Add indexes:
  - `uniqueIndex("idx_workspace_artifact_user_path").on(table.userId, table.folderPath, table.fileName)`
  - `index("idx_workspace_artifact_user_folder").on(table.userId, table.folderPath)`

## 2. Manual idempotent migration (`lib/db/migrations/0007_workspace_filesystem.sql`)

Do **not** run `drizzle-kit generate` (pre-existing `0003`/`0004` snapshot collision). Author `0007_workspace_filesystem.sql` manually and append entry `idx: 7` (`tag: "0007_workspace_filesystem"`) to `lib/db/migrations/meta/_journal.json`.

Migration steps (all idempotent):

1. `CREATE TABLE IF NOT EXISTS "workspace_folder" (...)` and its indexes.
2. `ALTER TABLE "workspace_artifact" ALTER COLUMN "chat_id" DROP NOT NULL;`
3. Replace the foreign key on `chat_id` so it uses `ON DELETE SET NULL` (drop old constraint if present, re-add with `ON DELETE SET NULL`).
4. `ALTER TABLE "workspace_artifact" ADD COLUMN IF NOT EXISTS`:
   - `"folder_path" text NOT NULL DEFAULT '/'`
   - `"file_name" text`
   - `"starred" boolean NOT NULL DEFAULT false`
   - `"tags" jsonb NOT NULL DEFAULT '[]'::jsonb`
5. Backfill `"file_name"` for existing rows where `file_name IS NULL`:
   - Slugify `title` (lowercase, non-alphanumerics → `-`, fallback `"untitled"`) + canonical extension by `kind` (`.md`, `.sheet.json`, `.slides.json`, `.board.json`, `.media.json`, `.browser.json`).
   - Append `"-<shortId>"` when two rows for the same `(user_id, folder_path)` collide so the unique index succeeds deterministically.
6. `ALTER TABLE "workspace_artifact" ALTER COLUMN "file_name" SET NOT NULL;`
7. `CREATE UNIQUE INDEX IF NOT EXISTS "idx_workspace_artifact_user_path" ...`
8. `CREATE INDEX IF NOT EXISTS "idx_workspace_artifact_user_folder" ...`

## 3. Pure POSIX path & serialization engine (`lib/canvas/vfs.ts`)

Use **relative `.ts` imports only** (no `@/` aliases, no React, no DB imports) so `node --test` can run tests directly.

### Constants

- `VFS_MAX_PATH_LENGTH = 512`
- `VFS_MAX_SEGMENT_LENGTH = 120`
- `VFS_MAX_DEPTH = 12`
- `CANONICAL_EXTENSIONS`:
  - `document`: `.md`
  - `sheet`: `.sheet.json`
  - `slides`: `.slides.json`
  - `board`: `.board.json`
  - `media`: `.media.json`
  - `browser`: `.browser.json`

### Exported helpers

- `normalizeFolderPath(raw: string): VfsPathResult`:
  - Converts `\` → `/`, trims whitespace, prepends `/` if omitted, collapses duplicate slashes, removes trailing slash (except root `"/"`).
  - Rejects empty segment `.` or `..`, NUL bytes (`\0`), control chars, depth > `VFS_MAX_DEPTH`, segment > `VFS_MAX_SEGMENT_LENGTH`, or path > `VFS_MAX_PATH_LENGTH`.
- `normalizeFilePath(raw: string): { ok: true; folderPath: string; fileName: string; fullPath: string } | { ok: false; error: string }`:
  - Rejects paths ending in `/` or equal to `"/"`.
  - Validates folder prefix via `normalizeFolderPath` and sanitizes/validates `fileName`.
- `splitFilePath(fullPath: string)` and `joinVfsPath(folderPath: string, fileName: string): string`.
- `getAncestorFolderPaths(folderPath: string): string[]`:
  - e.g. `"/projects/apollo/drafts"` → `["/projects", "/projects/apollo", "/projects/apollo/drafts"]`.
- `slugifyFileName(title: string, kind: WorkspaceArtifactKind): string`.
- `resolveCollisionFileName(desiredName: string, existingNames: ReadonlySet<string>): string`:
  - Handles multi-part extensions properly: `budget.sheet.json` → `budget (2).sheet.json`, `charter.md` → `charter (2).md`.
- `isDescendantFolderPath(candidate: string, ancestor: string): boolean`.
- `rewriteFolderPrefix(path: string, fromPrefix: string, toPrefix: string): string`.
- `inferArtifactKindFromFileName(fileName: string): WorkspaceArtifactKind | null`:
  - Maps `.md`/`.markdown`/`.txt` → `document`, `.sheet.json`/`.csv`/`.xlsx` → `sheet`, `.slides.json` → `slides`, `.board.json` → `board`, `.media.json`/`.png`/`.jpg`/`.jpeg`/`.webp`/`.pdf` → `media`, `.browser.json` → `browser`.
- `serializeArtifactForFile(title: string, content: WorkspaceArtifactContent): { fileName: string; mimeType: string; text: string }`.
- `parseFileToArtifactContent(fileName: string, text: string): { ok: true; kind: WorkspaceArtifactKind; title: string; content: WorkspaceArtifactContent } | { ok: false; error: string }`.

## 4. Database VFS operations (`lib/db/vfs.ts`)

Every function requires `userId` and verifies ownership strictly:

- `isVfsSchemaMissingError(error: unknown): boolean` (catches `42P01` / `42703` until migration `0007` runs).
- `ensureFolderPath(userId, folderPath)` — inserts missing ancestor folders (`mkdir -p`) idempotently.
- `listVfsTree(userId, options?: { folderPath?; recursive?; kind?; query?; starred? })` — returns `{ folders, files }` with normalized paths, version counts, `starred`, `tags`, `chatId`, and `updatedAt`.
- `createFolder(userId, rawPath)` — validates via `normalizeFolderPath` and calls `ensureFolderPath`.
- `renameOrMoveFolder(userId, fromPath, toPath)`:
  - Rejects moving `"/"` or moving a folder into its own descendant (`isDescendantFolderPath`).
  - Rewrites matching `workspace_folder.path` rows and `workspace_artifact.folder_path` rows in one transaction.
- `deleteFolder(userId, path, mode: "move-to-root" | "delete-recursive")`:
  - Rejects deleting `"/"`.
  - `"move-to-root"` moves contained files to `"/"` using `resolveCollisionFileName` before deleting folder rows.
  - `"delete-recursive"` deletes descendant folders and contained artifacts.
- `getArtifactByPath(userId, fullPath)` — returns `WorkspaceArtifactWithVersionsDto | null` with VFS metadata.
- `copyArtifactToPath(userId, { sourceArtifactId | fromPath, toPath, targetChatId?, conflict: "rename" | "overwrite" })`:
  - Creates a new independent artifact + initial version (`author` preserved or `"user"`) when `"rename"` or target doesn't exist.
  - Creates a new version checkpoint on the target artifact when `"overwrite"` and kinds match.
- `moveArtifactToPath(userId, { artifactId | fromPath, toPath, conflict?: "rename" | "fail" })`:
  - Ensures destination folder exists and updates `(folderPath, fileName)`.
- `attachLibraryArtifactToChat(userId, artifactId, chatId, mode: "move" | "copy")`:
  - Verifies target `chatId` belongs to `userId`.
  - `"move"` links `chatId` on the artifact; `"copy"` clones it into the chat while preserving the Library copy.
- `updateArtifactVfsMeta(userId, artifactId, { starred?, tags? })`.

Also update [artifacts.ts](../../lib/db/artifacts.ts) `createArtifact` to populate `folderPath` (default `"/"`) and a collision-safe `fileName` derived from `title` + `kind` so every newly created chat artifact automatically appears cleanly inside the Library tree.

## Verification

- Add **`lib/__tests__/vfs.test.ts`** covering:
  - `normalizeFolderPath` / `normalizeFilePath` (Windows backslashes, duplicate slashes, trailing slash stripping, root `"/"`, rejecting `..`, NUL bytes, excessive depth).
  - `getAncestorFolderPaths`, `isDescendantFolderPath`, `rewriteFolderPrefix`.
  - `resolveCollisionFileName` with single (`.md`) and multi-part (`.sheet.json`) extensions.
  - `serializeArtifactForFile` and `parseFileToArtifactContent` round-trips for all 6 kinds.
  - `inferArtifactKindFromFileName` for native and imported formats.
- Apply migration `0007_workspace_filesystem.sql` via `.\node_modules\.bin\drizzle-kit.cmd migrate`.
- Run `node --test lib/__tests__/*.test.ts` and `pnpm typecheck`.
