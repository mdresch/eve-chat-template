# Workspace library & virtual filesystem plan

Implementation plan for adding a **Postgres-backed Virtual Filesystem & Library** (`/library`) to `eve-chat-template`. All documents, spreadsheets, slide decks, boards, media galleries, and browser snapshots remain stored in **Neon Postgres** as the single source of truth — organized by real folders and POSIX paths — with bidirectional **copy from / copy to** workflows across:

1. **Folders inside Postgres** (copy, move, rename, organize, star, tag)
2. **Chats** (attach or copy Library files into any chat without losing them if a chat is deleted)
3. **Local computer** (drag-and-drop file/folder upload, native single-file download, folder `.zip` export)
4. **Isolated sandboxes** (copy virtual files/folders to & from Docker, Hyper-V MXC, or Vercel Sandbox)

## Layout architecture

### Dedicated `/library` workspace

```text
┌──────────────┬────────────────────────────────┬───────────────────────────────────┐
│ Left Sidebar │  Center: Library Browser       │  Right: Inline Canvas Editor      │
│ (Folder Tree)│  / projects / apollo           │  (Optional split — reuses         │
│              │  [+ File] [+ Folder] [Import]  │   CanvasHost directly)            │
│ ▸ /          │  ────────────────────────────  │  ───────────────────────────────  │
│ ▾ /projects  │  Filter: [All] [Doc] [Sheet]   │  /projects/apollo/charter.md      │
│   ▾ apollo   │  Search...          [★ Starred]│  TipTap / Sheet / Slides / Board  │
│     • drafts │  • charter.md          v4  ★   │  / Media / Browser Editor         │
│ ▸ /finance   │  • budget.sheet.json   v2      │  (autosave • versions • export)   │
│ ▸ /templates │  • deck.slides.json    v1      │                                   │
│              │  Row menu: Copy | Move | Zip   │  [Copy to sandbox] [Attach chat]  │
└──────────────┴────────────────────────────────┴───────────────────────────────────┘
```

### In-chat Canvas integration

Inside `/chat/[id]`, the `CanvasHost` header displays a clickable folder path pill next to the artifact title:

```text
[Doc] /projects/apollo/charter.md   [Move] [Copy to Library] [Ask eve] [v4 (6)]
```

The `+` new-artifact dropdown adds **"Open from Library"** so users can pick any existing virtual file path and copy or attach it directly into the active conversation.

## Canonical file extensions & conversions

Every artifact stores a normalized `(folder_path, file_name)` pair unique per user.

| Artifact kind | Canonical VFS filename | Local import formats | Local / Zip export formats | Sandbox materialization |
| --- | --- | --- | --- | --- |
| `document` | `<slug>.md` | `.md`, `.markdown`, `.txt` | `.md` (`.docx` on single download) | UTF-8 Markdown `.md` |
| `sheet` | `<slug>.sheet.json` | `.sheet.json`, `.csv`, `.xlsx` | `.sheet.json` or `.xlsx` / `.csv` | `.sheet.json` (+ optional `.csv`) |
| `slides` | `<slug>.slides.json` | `.slides.json` | `.slides.json` or `.pptx` | `.slides.json` |
| `board` | `<slug>.board.json` | `.board.json`, `.csv` | `.board.json` or `.csv` | `.board.json` (+ optional `.csv`) |
| `media` | `<slug>.media.json` | `.media.json`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.pdf` | `.media.json` (plus extracted images) | `.media.json` (plus decoded images) |
| `browser` | `<slug>.browser.json` | `.browser.json` | `.browser.json` | `.browser.json` (+ optional `.md` excerpt) |

## Existing baseline in this repository

These existing modules are extended rather than rebuilt:

- **Database schema**: [schema.ts](../../lib/db/schema.ts) (`workspaceArtifact`, `workspaceArtifactVersion`).
- **Artifact queries**: [artifacts.ts](../../lib/db/artifacts.ts) (`createArtifact`, `listArtifactsByChat`, `listRecentArtifactsByUser`, `checkpointArtifactVersion`).
- **Canvas types & registry**: [types.ts](../../lib/canvas/types.ts) and [registry.ts](../../components/canvas/registry.ts).
- **Canvas host & editors**: [canvas-host.tsx](../../components/canvas/canvas-host.tsx) and [session-chat-page.tsx](../../app/_components/session-chat-page.tsx).
- **Media safety validator**: [media-schema.ts](../../lib/canvas/media-schema.ts) (`isSafeMediaSrc`).
- **Sidebar & PPR pattern**: [sidebar.tsx](../../components/chat/sidebar.tsx) (`<Suspense>`-wrapped `SidebarNavLinks`).
- **Sandbox runtime helpers**: [client.ts](../../lib/mxc/client.ts) and [bash.ts](../../agent/tools/bash.ts).

## Roadmap

| Phase | Document | Scope | Key target files | New packages | Depends on |
| --- | --- | --- | --- | --- | --- |
| Phase 1 | [phase-1-schema-vfs-engine.md](./phase-1-schema-vfs-engine.md) | `workspace_folder` table, nullable `chat_id` & VFS columns on `workspace_artifact`, migration `0007`, pure POSIX path engine, DB operations, unit tests | `lib/db/schema.ts`, `lib/db/migrations/0007_workspace_filesystem.sql`, `lib/canvas/vfs.ts`, `lib/db/vfs.ts`, `lib/__tests__/vfs.test.ts` | — | — |
| Phase 2 | [phase-2-library-ui-and-tree.md](./phase-2-library-ui-and-tree.md) | `/library` page with collapsible folder tree & inline `CanvasHost`, sidebar link, copy/move/attach APIs & Server Actions, in-chat path pill | `app/api/library/route.ts`, `app/actions/library.ts`, `app/(chat)/library/page.tsx`, `components/library/library-workspace.tsx`, `components/library/folder-tree.tsx`, `components/chat/sidebar.tsx`, `components/canvas/canvas-host.tsx` | — | Phase 1 |
| Phase 3 | [phase-3-copy-from-to-local-and-sandbox.md](./phase-3-copy-from-to-local-and-sandbox.md) | Local file/folder upload, single-file & folder `.zip` export, copy virtual files/folders to & from active Docker / Hyper-V MXC / Vercel sandboxes | `lib/canvas/vfs-transfer.ts`, `app/api/library/import/route.ts`, `app/api/library/export/route.ts`, `app/api/library/copy-to-sandbox/route.ts`, `app/api/library/copy-from-sandbox/route.ts`, `lib/__tests__/vfs-transfer.test.ts` | `jszip` (optional; or lightweight zip writer) | Phases 1–2 |
| Phase 4 | [phase-4-eve-vfs-tools.md](./phase-4-eve-vfs-tools.md) | 9 concise `eve` tools (`vfs_list`, `vfs_mkdir`, `vfs_read`, `vfs_write`, `vfs_copy`, `vfs_move`, `vfs_delete`, `vfs_copy_to_sandbox`, `vfs_copy_from_sandbox`) | `agent/tools/vfs_*.ts` | — | Phases 1 & 3 |

## Verification & security checklist

### Verification commands

- **Unit tests** (pure TypeScript modules with relative `.ts` imports only):
  ```bash
  node --test lib/__tests__/*.test.ts
  ```
- **Typecheck**:
  ```bash
  pnpm typecheck
  # Windows sandbox fallback:
  .\node_modules\.bin\next.cmd typegen; if ($LASTEXITCODE -eq 0) { .\node_modules\.bin\tsgo.cmd --noEmit -p tsconfig.json }
  ```
- **Production build**:
  ```bash
  pnpm build
  ```

### Security & operational invariants

- **Strict tenant isolation**: scope every folder, virtual path lookup, copy, move, export, import, and sandbox transfer by authenticated `userId`.
- **Manual idempotent Drizzle migrations**: write `0007_workspace_filesystem.sql` manually with `IF NOT EXISTS` DDL and append to `lib/db/migrations/meta/_journal.json`. Do **not** run `drizzle-kit generate` because of the pre-existing `0003`/`0004` snapshot collision.
- **POSIX path safety**: normalize `\` → `/`, collapse duplicate slashes, and reject `..` traversal, NUL bytes, control characters, and reserved names before hitting Postgres or sandboxes.
- **Transfer & upload caps**: enforce a 10 MB per-file upload cap, 5 MB inline media cap via `isSafeMediaSrc`, bounded batch file counts (e.g., max 100 files per folder import/export), and bounded `.zip` archive sizes.
- **Sandbox containment**: sandbox copy targets must stay strictly inside the sandbox workspace root (`/workspace` for Linux Docker/Vercel Sandbox, `C:\workspace` for Hyper-V MXC).
- **Next.js 16 PPR compliance**: wrap any `usePathname()` or `useSearchParams()` reader rendered on `/library` or `/chat/[id]` inside `<Suspense>`.
