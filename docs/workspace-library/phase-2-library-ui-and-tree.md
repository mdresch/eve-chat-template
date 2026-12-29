# Phase 2: `/library` UI, folder tree & in-chat path integration

**Goal:** Expose the Postgres virtual filesystem through a dedicated `/library` workspace, a sidebar nav link, and lightweight folder/copy/move controls inside the existing in-chat `CanvasHost`.

## 1. API routes & Server Actions

### `app/api/library/route.ts`
- `GET ?path=/&recursive=false&kind=&q=&starred=false`:
  - Authenticated via `getServerViewer(setupStatus)`.
  - Returns `{ folders, files }` from `listVfsTree(viewer.id, ...)`.
  - Returns empty lists gracefully when `isVfsSchemaMissingError` triggers.

### `app/actions/library.ts`
Authenticated Server Actions (all scoped to `viewer.id`):
- `createFolderAction(path)`
- `renameOrMoveFolderAction({ fromPath, toPath })`
- `deleteFolderAction({ path, mode })`
- `copyArtifactToPathAction({ sourceArtifactId, toPath, targetChatId?, conflict })`
- `moveArtifactToPathAction({ artifactId, toPath, conflict? })`
- `attachLibraryArtifactToChatAction({ artifactId, chatId, mode })`
- `updateArtifactVfsMetaAction({ artifactId, starred?, tags? })`
- `createLibraryArtifactAction({ folderPath, kind, title })` — creates an artifact directly in `/library` with `chatId: null`.

## 2. Sidebar navigation ([sidebar.tsx](../../components/chat/sidebar.tsx))

- Add a **Library** nav link (`href="/library"`, `FolderTreeIcon`) inside `<Suspense>`-wrapped `SidebarNavLinks`, right next to **Templates**.
- Preserve Next.js 16 `cacheComponents: true` / PPR compliance — never call `usePathname()` outside `<Suspense>`.

## 3. Dedicated `/library` route

### `app/(chat)/library/page.tsx`
- Server Component wrapper rendering `<LibraryWorkspace />` inside `<Suspense fallback={null}>` (matching `/templates` and `/settings`).

### Components under `components/library/`

1. **`components/library/folder-tree.tsx`**:
   - Renders the nested virtual folder tree starting at `/`.
   - Supports expand/collapse, active folder highlight, inline `+ New Folder`, rename, delete (modal letting user choose **Move files to `/`** or **Delete contents**), and HTML5 drag-and-drop drop targets so dragging an artifact row onto any folder moves it immediately.

2. **`components/library/copy-move-dialog.tsx`**:
   - Reusable dialog for **Copy to path…** and **Move to path…**:
     - Folder selector dropdown populated from all existing folders + ability to type a brand-new folder path (auto-created like `mkdir -p`).
     - Filename input with live collision preview (`charter (2).md`).
     - Conflict toggle when copying (`Rename` vs `Overwrite` if matching kind).

3. **`components/library/library-workspace.tsx`**:
   - **3-pane layout** (responsive on mobile with list ↔ editor switcher):
     - **Left pane:** `FolderTree` + quick views (`All files`, `Starred`).
     - **Center pane:** Clickable path breadcrumb (`/ / projects / apollo`), search input, kind filter chips (`All`, `Doc`, `Sheet`, `Slides`, `Board`, `Media`, `Browser`), `+ New` dropdown, `Import` button (Phase 3), and file table/grid showing icon, filename, title, version badge, updated time, star toggle, and overflow menu:
       - **Open in editor**
       - **Copy to path…**
       - **Move to path…**
       - **Attach to chat** (picks a recent chat or starts a new chat with that artifact open)
       - **Copy to sandbox** (Phase 3)
       - **Download** / **Delete**
     - **Right pane (split when a file is selected):** Reuses [canvas-host.tsx](../../components/canvas/canvas-host.tsx) directly so every editor (`Document`, `Sheet`, `Slides`, `Board`, `Media`, `Browser`) works identically inside `/library` with autosave, checkpoints, and version history — no chat required.
   - Honors `?path=/projects/apollo/charter.md` query parameter inside a tiny `<Suspense fallback={null}>` child calling `useSearchParams()`.

## 4. In-chat Canvas integration

Update [canvas-host.tsx](../../components/canvas/canvas-host.tsx) and [session-chat-page.tsx](../../app/_components/session-chat-page.tsx):

- Display a compact clickable virtual path pill in the active artifact header (e.g. `/projects/apollo/charter.md`) linking to `/library?path=...`.
- Add header overflow menu actions:
  - **Move to folder…** (opens `CopyMoveDialog` in move mode)
  - **Copy to Library path…** (opens `CopyMoveDialog` in copy mode)
- Add **"Open from Library"** entry inside the `+` new-artifact dropdown: opens a compact searchable picker listing virtual files by path and lets the user **Attach (link)** or **Copy** into the current chat.

## Verification

- Verify `/library` renders cleanly with Next.js 16 PPR (zero blocking-route warnings).
- Create nested folders (`/projects/apollo/specs`), move/drag files across folders, copy with collision rename (`charter (2).md`), star/filter, edit inside the inline `CanvasHost`, and verify changes persist across reloads.
- Open a Library file from inside `/chat/[id]`, delete the chat, and confirm the Library file remains intact in `/library` with `chatId: null`.
- Run `node --test lib/__tests__/*.test.ts`, `pnpm typecheck`, and `pnpm build`.
