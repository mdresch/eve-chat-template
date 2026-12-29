# Phase 4: `eve` VFS tools & bidirectional workflows

**Goal:** Let `eve` browse, organize, read, write, copy, move, and delete Postgres Library files by POSIX path — and copy files cleanly to and from the active sandbox — while keeping full version history and user rollback controls.

## Tool discovery rule

Follow the repository convention: **one default-exported `defineTool` per file in `agent/tools/`** (filename equals the model-facing tool name). Always read `ctx.session.auth.current?.principalId` and reject unauthenticated/anonymous callers.

## Tool specifications (`agent/tools/vfs_*.ts`)

| File / tool name | Input schema | Behavior |
| --- | --- | --- |
| `vfs_list.ts` | `{ path?: string, recursive?: boolean, kind?: WorkspaceArtifactKind, query?: string, starred?: boolean }` | Lists folders and files under `path` (default `"/"`) with path, kind, title, version number, starred flag, and tags. |
| `vfs_mkdir.ts` | `{ path: string }` | Creates a virtual folder (and missing parent folders, like `mkdir -p`). |
| `vfs_read.ts` | `{ path: string }` | Reads an artifact's active version content by POSIX path (for `media`, returns metadata only — never multi-MB base64 blobs). |
| `vfs_write.ts` | `{ path: string, kind?: WorkspaceArtifactKind, markdown?: string, content?: Record<string, unknown>, summary?: string, overwrite?: boolean }` | Creates a new artifact at `path` or checkpoints a new `eve`-authored version if `path` exists and `overwrite` is true. Infers `kind` from extension when omitted. |
| `vfs_copy.ts` | `{ fromPath: string, toPath: string, overwrite?: boolean }` | Copies a virtual file inside Postgres to a new path (auto-creates parent folders, respects `rename` vs `overwrite`). |
| `vfs_move.ts` | `{ fromPath: string, toPath: string }` | Moves or renames a virtual file or folder subtree inside Postgres. |
| `vfs_delete.ts` | `{ path: string, recursive?: boolean }` | Deletes a virtual file (or folder when `recursive: true`; refuses deleting `"/"`). |
| `vfs_copy_to_sandbox.ts` | `{ fromPath: string, sandboxPath?: string, recursive?: boolean }` | Materializes a virtual file or folder tree from Postgres into the chat's active sandbox directory (`/workspace/...` or `C:\workspace\...`). |
| `vfs_copy_from_sandbox.ts` | `{ sandboxPath: string, toPath: string, kind?: WorkspaceArtifactKind, summary?: string, overwrite?: boolean }` | Reads a file generated inside the sandbox and saves/checkpoints it as an `eve`-authored artifact in Postgres Library. |

## Return shape & live Canvas refresh

Tools that create or mutate an artifact (`vfs_write`, `vfs_copy`, `vfs_copy_from_sandbox`) return the standard card shape consumed by `extractCanvasArtifactCard` in [types.ts](../../lib/canvas/types.ts):

```ts
{
  artifactId: string,
  chatId: string | null,
  kind: WorkspaceArtifactKind,
  title: string,
  versionNumber: number,
  summary: string,
  folderPath: string,
  fileName: string,
  fullPath: string,
}
```

Returning this shape ensures:
- Inline **Open in Canvas** cards render automatically in chat messages.
- `SessionChatPage` refreshes the artifact list and opens the newly written/copied file inside the right-hand canvas pane.
- The `ArtifactDiffBar` review banner offers **View diff**, **Keep**, and **Revert to vN** whenever `eve` overwrites an existing virtual file.

## Example end-to-end workflows

1. **Template cloning inside Postgres**
   > *"Copy `/templates/project-charter.md` to `/projects/apollo/charter.md` and customize it with today's scope notes."*
   - `eve` calls `vfs_copy` → `vfs_read` → `vfs_write` (`overwrite: true`, `summary: "Customized charter for Project Apollo"`).

2. **Cross-chat knowledge reuse**
   > *"Find everything under `/research/pricing/` and summarize the gaps into `/reports/pricing-gaps.md`."*
   - `eve` calls `vfs_list({ path: "/research/pricing", recursive: true })` → `vfs_read` → `vfs_write`.

3. **Sandbox analysis round-trip**
   > *"Copy `/finance/q4-budget.sheet.json` into the sandbox, run a Python sensitivity script on it, and save the generated chart and report back to `/finance/q4-forecast/`."*
   - `eve` calls `vfs_copy_to_sandbox` → `bash` (runs Python in Docker/Hyper-V/Vercel Sandbox) → `vfs_copy_from_sandbox` for both `forecast.md` and `chart.png`.

## Verification

- Add tool validation checks confirming every `vfs_*` tool rejects unauthenticated callers and traversal paths (`..`).
- Verify `node --test lib/__tests__/*.test.ts` and `pnpm typecheck` pass with zero errors.
- Manually test all three end-to-end workflows inside a live chat session and confirm the resulting files appear in `/library` with accurate version history and rollback support.
